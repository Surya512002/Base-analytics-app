import { describe, it, expect, vi } from "vitest";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { BASE_TX_GAS_CAP, buildContractCall, bundleCallsViaMulticall3, fitStockGasToTxCap, MULTICALL3_ADDRESS, STOCK_SWAP_GAS, TOO_BIG_FOR_ONE_TX, withStockGasHint, withStockGasPad } from "@/lib/utils/tx";
import { orderGas } from "@/lib/swap/zap-batch";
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

describe("a batch of many stock sales fits in one Base transaction", () => {
  // One sale leg as the sell box builds it: approve the router, pay the fee, swap. All three touch the stock token.
  const stockCall = (data: `0x${string}`) => withStockGasHint(buildContractCall(AAPL as `0x${string}`, data));
  const exactApprove = ("0x095ea7b3" + "0".repeat(24) + SLIPSTREAM_V2_ROUTER.slice(2).toLowerCase() + "0".repeat(60) + "ffff") as `0x${string}`;
  const leg = () => [stockCall(exactApprove), stockCall(("0xa9059cbb" + "0".repeat(24) + "3".repeat(40) + "0".repeat(63) + "1") as `0x${string}`), withStockGasHint(stockSwap)];
  const legs = (n: number) => Array.from({ length: n }, leg).flat();
  const total = (calls: { gas?: bigint }[]) => calls.reduce((s, c) => s + (c.gas ?? BigInt(100_000)), BigInt(1_000_000));

  it("leaves a small sale's limits as they were", () => {
    expect(fitStockGasToTxCap(legs(3))).toEqual(legs(3));
  });

  it("lowers the swap limits of nine stocks under Base's cap, never below what a stock swap needs", () => {
    expect(total(legs(9))).toBeGreaterThan(BASE_TX_GAS_CAP); // what Coinbase Wallet refused
    const fitted = fitStockGasToTxCap(legs(9))!;
    expect(total(fitted)).toBeLessThanOrEqual(BASE_TX_GAS_CAP);
    // Measured needs: a stock swap up to ~876k, a stock approve or transfer ~50k.
    expect(fitted.filter((c) => c.to === stockSwap.to).every((c) => c.gas! >= BigInt(1_000_000))).toBe(true);
    expect(fitted.filter((c) => c.to !== stockSwap.to).every((c) => c.gas! >= BigInt(100_000))).toBe(true);
    // Twelve stocks also trims the swaps themselves.
    const twelve = fitStockGasToTxCap(legs(12))!;
    expect(total(twelve)).toBeLessThanOrEqual(BASE_TX_GAS_CAP);
    expect(twelve.filter((c) => c.to === stockSwap.to).every((c) => c.gas! >= BigInt(1_000_000) && c.gas! < STOCK_SWAP_GAS)).toBe(true);
  });

  it("refuses a batch that can't fit, before the wallet opens", async () => {
    expect(fitStockGasToTxCap(legs(14))).toBeNull(); // 14 x (approve, fee, swap) can't fit even at the measured floors
    const sent: string[] = [];
    const provider = {
      request: async ({ method }: { method: string }) => {
        sent.push(method);
        if (method === "eth_chainId") return "0x2105";
        if (method === "eth_accounts") return [USER];
        if (method === "wallet_getCapabilities") return { "0x0": { gasLimitOverride: { supported: true } }, "0x2105": { atomic: { status: "supported" } } };
        return `0x${"b".repeat(64)}`;
      },
    };
    await expect(sendAppTransactions("coinbase", USER, legs(14), { provider })).rejects.toThrow(TOO_BIG_FOR_ONE_TX);
    expect(sent).not.toContain("wallet_sendCalls");
  });

  it("sends nine stocks with per-call limits that add up under the cap", async () => {
    let calls: Array<{ capabilities?: { gasLimitOverride: { value: string } } }> = [];
    const provider = {
      request: async ({ method, params }: { method: string; params?: any }) => {
        if (method === "eth_chainId") return "0x2105";
        if (method === "eth_accounts") return [USER];
        if (method === "wallet_getCapabilities") return { "0x0": { gasLimitOverride: { supported: true } }, "0x2105": { atomic: { status: "supported" } } };
        if (method === "wallet_sendCalls") { calls = params[0].calls; return `0x${"b".repeat(64)}`; }
        return null;
      },
    };
    await sendAppTransactions("coinbase", USER, legs(9), { provider });
    const limits = calls.map((c) => (c.capabilities ? BigInt(c.capabilities.gasLimitOverride.value) : BigInt(100_000)));
    expect(limits.reduce((a, b) => a + b, BigInt(1_000_000))).toBeLessThanOrEqual(BASE_TX_GAS_CAP);
  });

  it("caps a browser wallet's one-step order at Base's limit", () => {
    expect(orderGas(7)).toBe(BigInt(3_750_000));
    expect(orderGas(50)).toBe(BASE_TX_GAS_CAP);
  });
});
