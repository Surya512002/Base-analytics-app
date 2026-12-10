import { describe, it, expect, vi } from "vitest";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { buildContractCall, bundleCallsViaMulticall3, MULTICALL3_ADDRESS, STOCK_SWAP_GAS, withStockGasHint, withStockGasPad } from "@/lib/utils/tx";
import { encodeSlipstreamPathSwap, SLIPSTREAM_V2_ROUTER } from "@/lib/launchpad/slipstream";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";

vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({ getTransactionReceipt: async () => ({}), waitForTransactionReceipt: async () => ({ status: "success" }) }),
  withRpcRetry: (fn: () => unknown) => fn(),
}));

const USER = "0x1111111111111111111111111111111111111111" as const;
const WETH = "0x4200000000000000000000000000000000000006";
const AAPL = "0xb200000000000000000000c2e324d24d7eecd1fb";
const path = `0x${WETH.slice(2)}000064${USDC_BASE.slice(2)}000064${AAPL.slice(2)}` as `0x${string}`;

// The same swap that failed on-chain: ETH -> WETH -> USDC -> AAPLc through the Slipstream router.
const stockSwap = buildContractCall(
  SLIPSTREAM_V2_ROUTER,
  encodeSlipstreamPathSwap({ path, recipient: USER, amountIn: BigInt(363706182633749), amountOutMinimum: BigInt(171362) }),
  BigInt(363706182633749)
);
const ethTransfer = buildContractCall("0x2222222222222222222222222222222222222222", "0x", BigInt(1));
const usdcApprove = buildContractCall(USDC_BASE as `0x${string}`, ("0x095ea7b3" + "0".repeat(24) + "2626664c2603336e57b271c5c0b26f421741e481" + "f".repeat(64)) as `0x${string}`);

describe("calls that move a tokenized stock", () => {
  it("get a gas limit above the ~870k a stock swap needs; other calls do not", () => {
    expect(withStockGasHint(stockSwap).gas).toBe(STOCK_SWAP_GAS);
    expect(STOCK_SWAP_GAS).toBeGreaterThan(BigInt(1_000_000));
    expect(withStockGasHint(ethTransfer).gas).toBeUndefined();
    expect(withStockGasHint(usdcApprove).gas).toBeUndefined();
    // A sale also calls the stock token itself (approve, fee transfer); wallets cannot estimate it, a precompile.
    const stockApprove = buildContractCall(AAPL as `0x${string}`, usdcApprove.data);
    expect(withStockGasHint(stockApprove).gas).toBe(BigInt(200_000));
    // A limit someone already set is kept.
    expect(withStockGasHint({ ...stockSwap, gas: BigInt(2_000_000) }).gas).toBe(BigInt(2_000_000));
  });

  it("reaches the wallet: eth_sendTransaction for a browser wallet, wallet_sendCalls for a smart wallet", async () => {
    const run = async (conn: "metamask" | "coinbase") => {
      const sent: Array<{ method: string; params: any }> = [];
      const provider = {
        request: async ({ method, params }: { method: string; params?: any }) => {
          sent.push({ method, params });
          if (method === "eth_chainId") return "0x2105";
          if (method === "eth_accounts") return [USER];
          if (method === "wallet_getCapabilities") return { "0x2105": { atomic: { status: "supported" } } }; // smart wallet
          if (method === "eth_sendTransaction") return `0x${"a".repeat(64)}`;
          if (method === "wallet_sendCalls") return `0x${"b".repeat(64)}`;
          return null;
        },
      };
      await sendAppTransactions(conn, USER, [stockSwap], { provider });
      return sent;
    };
    const browserSent = await run("metamask");
    const sentBrowserCalls = browserSent.filter((s) => s.method === "eth_sendTransaction").length;
    const browser = browserSent.find((s) => s.method === "eth_sendTransaction")!;
    expect(BigInt(browser.params[0].gas)).toBe(STOCK_SWAP_GAS);
    const smart = (await run("coinbase")).find((s) => s.method === "wallet_sendCalls")!;
    expect(BigInt(smart.params[0].calls[0].gas)).toBe(STOCK_SWAP_GAS);
    // A smart wallet ignores the limit, so the batch also carries a gas pad after the swap; a browser wallet does not.
    expect(smart.params[0].calls).toHaveLength(2);
    expect(smart.params[0].calls[1].to.toLowerCase()).toBe(MULTICALL3_ADDRESS.toLowerCase());
    expect(sentBrowserCalls).toBe(1);
  });

  it("sets the limit through gasLimitOverride, with no pad, when the wallet offers it", async () => {
    const sent: Array<{ method: string; params: any }> = [];
    const provider = {
      request: async ({ method, params }: { method: string; params?: any }) => {
        sent.push({ method, params });
        if (method === "eth_chainId") return "0x2105";
        if (method === "eth_accounts") return [USER];
        if (method === "wallet_getCapabilities") return { "0x0": { gasLimitOverride: { supported: true } }, "0x2105": { atomic: { status: "supported" } } };
        if (method === "wallet_sendCalls") return `0x${"b".repeat(64)}`;
        return null;
      },
    };
    await sendAppTransactions("coinbase", USER, [stockSwap], { provider });
    const calls = sent.find((s) => s.method === "wallet_sendCalls")!.params[0].calls;
    expect(calls).toHaveLength(1);
    expect(BigInt(calls[0].capabilities.gasLimitOverride.value)).toBe(STOCK_SWAP_GAS);
  });

  it("keeps the limit when a stock swap is bundled through Multicall3", () => {
    expect(bundleCallsViaMulticall3([stockSwap, ethTransfer]).gas).toBe(STOCK_SWAP_GAS);
    expect(bundleCallsViaMulticall3([ethTransfer, ethTransfer]).gas).toBeUndefined();
  });

  it("pads a bundled stock swap, so a wallet that sends its own estimate still has spare gas", () => {
    // The pad is a third call inside the bundle; a bundle without a stock is left alone.
    const count = (data: string) => Number(BigInt(`0x${data.slice(74, 138)}`));
    expect(count(bundleCallsViaMulticall3([stockSwap, ethTransfer]).data)).toBe(3);
    expect(count(bundleCallsViaMulticall3([ethTransfer, ethTransfer]).data)).toBe(2);
  });

  it("adds the gas pad only to batches that carry a stock call", () => {
    expect(withStockGasPad([ethTransfer])).toHaveLength(1);
    expect(withStockGasPad([usdcApprove, withStockGasHint(stockSwap)])).toHaveLength(3);
  });
});
