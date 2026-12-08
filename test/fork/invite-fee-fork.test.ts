/**
 * Stock trades with an inviter, on real Base in simulation only (eth_simulateV1: nothing is signed
 * or sent). Both ways the app sends a trade are checked:
 *  - smart wallets (Coinbase Wallet, Base app): the whole batch in one review;
 *  - browser wallets (MetaMask, Rabby): the batch folded into one Beefy Zap Router order.
 * Each must succeed, and the inviter must receive exactly half the fee.
 */
import { describe, expect, it } from "vitest";
import { createPublicClient, erc20Abi, http, parseAbiItem, type Address } from "viem";
import { base } from "viem/chains";
import { pushFeeSplitCalls } from "@/hooks/wallet/useAppTransactions";
import { encodeB20ApproveCalldata } from "@/lib/b20/encode";
import { encodeSlipstreamBuy, encodeSlipstreamExactInput, SLIPSTREAM_V2_ROUTER } from "@/lib/launchpad/slipstream";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { splitGrossAmount } from "@/lib/launchpad/fees";
import { wrapSwapBatchForBrowserWallet } from "@/lib/swap/zap-batch";
import { buildContractCall, withStockGasHint, type ContractCall } from "@/lib/utils/tx";

const RPC = process.env.ZAP_RPC_URL || "https://base-rpc.publicnode.com";
const client = createPublicClient({ chain: base, transport: http(RPC, { timeout: 60_000 }) });
const NVDA = "0xb20000000000000000000078ee7ce2fE4908108C" as Address;
const FRIEND = "0x3333333333333333333333333333333333333333" as Address;
// Slipstream pool spacings for NVDAc: against USDC and against WETH (as the app's quotes return them).
const USDC_TICKS = 10;
const WETH_TICKS = 50;

/** What eth_simulateV1 returns per call (the calls are built by hand, so viem can't type them). */
type Simulated = { results: Array<{ status: string; result?: unknown }> };
const simulateCalls = (args: object) => client.simulateCalls(args as never) as unknown as Promise<Simulated>;

/** A plain wallet (no code) that holds NVDAc, so its sale is a real one. */
async function holder(): Promise<{ wallet: Address; balance: bigint }> {
  const head = await client.getBlockNumber();
  const logs = await client.getLogs({ address: NVDA, event: parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)"), fromBlock: head - BigInt(45_000), toBlock: head });
  for (const l of logs.reverse()) {
    const wallet = l.args.to!;
    const code = await client.getCode({ address: wallet });
    if (code && code !== "0x") continue;
    const balance = await client.readContract({ address: NVDA, abi: erc20Abi, functionName: "balanceOf", args: [wallet] });
    if (balance > BigInt(1_000_000)) return { wallet, balance };
  }
  throw new Error("no NVDAc holder found");
}

/** Runs the calls in order, then reads what the inviter holds of `token` (null = ETH). */
async function simulate(from: Address, calls: ContractCall[], token: Address | null) {
  const read = token
    ? { to: token, abi: erc20Abi, functionName: "balanceOf", args: [FRIEND] }
    : { to: "0xcA11bde05977b3631167028862bE2a173976CA11" as Address, abi: [parseAbiItem("function getEthBalance(address) view returns (uint256)")], functionName: "getEthBalance", args: [FRIEND] };
  const before = await simulateRead(from, [], read);
  const r = await simulateCalls({
    account: from,
    stateOverrides: [{ address: from, balance: BigInt(10) ** BigInt(18) }],
    calls: [...calls.map(withStockGasHint).map((c) => ({ to: c.to, data: c.data, value: c.value, gas: c.gas })), read],
  });
  const statuses = r.results.map((x) => x.status);
  return { ok: statuses.every((s) => s === "success"), friendGot: (r.results.at(-1)!.result as bigint) - before };
}

async function simulateRead(from: Address, calls: never[], read: object): Promise<bigint> {
  const r = await simulateCalls({ account: from, calls: [...calls, read] });
  return r.results.at(-1)!.result as bigint;
}

describe("stock trades with an inviter, both wallet types", () => {
  it("a sale for USDC pays the inviter half the fee in the stock", async () => {
    const { wallet, balance } = await holder();
    const { net, fee } = splitGrossAmount(balance / BigInt(2), 10);
    const calls: ContractCall[] = [
      buildContractCall(NVDA, encodeB20ApproveCalldata(SLIPSTREAM_V2_ROUTER, net)),
      buildContractCall(SLIPSTREAM_V2_ROUTER, encodeSlipstreamExactInput({ tokenIn: NVDA, tokenOut: USDC_BASE as Address, recipient: wallet, amountIn: net, amountOutMinimum: BigInt(1), tickSpacing: USDC_TICKS })),
    ];
    pushFeeSplitCalls(calls, fee, { native: false, token: NVDA, creator: null, payer: wallet, inviter: FRIEND });
    expect(calls).toHaveLength(4);

    const smart = await simulate(wallet, calls, NVDA);
    expect(smart).toEqual({ ok: true, friendGot: fee / BigInt(2) });

    const zap = await wrapSwapBatchForBrowserWallet(client as never, wallet, calls);
    expect(zap!.calls.length).toBeLessThanOrEqual(2); // approve the router's TokenManager (if needed) + one order
    expect(await simulate(wallet, zap!.calls, NVDA)).toEqual({ ok: true, friendGot: fee / BigInt(2) });
  });

  it("a buy with ETH pays the inviter half the fee in ETH", async () => {
    const wallet = "0x7777777777777777777777777777777777777777" as Address;
    const { net, fee } = splitGrossAmount(BigInt(10) ** BigInt(15), 10);
    const swap = buildContractCall(SLIPSTREAM_V2_ROUTER, encodeSlipstreamBuy({ tokenOut: NVDA, recipient: wallet, amountIn: net, amountOutMinimum: BigInt(1), tickSpacing: WETH_TICKS }), net);
    const calls: ContractCall[] = [{ ...swap, anyCaller: true }];
    pushFeeSplitCalls(calls, fee, { native: true, token: NVDA, creator: null, payer: wallet, inviter: FRIEND });

    expect(await simulate(wallet, calls, null)).toEqual({ ok: true, friendGot: fee / BigInt(2) });
    const zap = await wrapSwapBatchForBrowserWallet(client as never, wallet, calls);
    expect(zap!.calls).toHaveLength(1); // ETH needs no approval: one prompt
    expect(await simulate(wallet, zap!.calls, null)).toEqual({ ok: true, friendGot: fee / BigInt(2) });
  });
});
