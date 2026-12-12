/**
 * A 0x trade from a browser wallet (MetaMask, Rabby) as one transaction: the 0x swap and the app's fee
 * run inside one Beefy Zap Router order. Real Base, simulation only (eth_simulateV1: nothing is signed
 * or sent). The quote comes from the live app, because only its server holds the 0x key.
 * Run: npm run test:fork -- zerox-zap
 */
import { describe, expect, it } from "vitest";
import { createPublicClient, erc20Abi, http, parseAbiItem, type Address } from "viem";
import { base } from "viem/chains";
import { pushFeeSplitCalls } from "@/hooks/wallet/useAppTransactions";
import { encodeB20ApproveCalldata } from "@/lib/b20/encode";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { splitGrossAmount } from "@/lib/launchpad/fees";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { wrapSwapBatchForBrowserWallet } from "@/lib/swap/zap-batch";
import { buildExternalSwapCall, type ContractCall } from "@/lib/utils/tx";

const RPC = process.env.ZAP_RPC_URL || "https://base-rpc.publicnode.com";
const APP = process.env.APP_URL || "https://baseanalytics.app";
const client = createPublicClient({ chain: base, transport: http(RPC, { timeout: 60_000 }) });
const USDC = USDC_BASE as Address;
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
// Tokens that trade only on Uniswap v4, so the app routes them through 0x. The first that 0x quotes is used.
const V4_ONLY = (process.env.ZEROX_TOKENS || "0x014e2644e412e83e054014887b38c6df058a0a16,0xfd1b9b203bec2b41ebdc80a75f638cbc604fcdc8,0x0317d6f3ca7a344e5ad3f15987c02c91ed9b34fb,0x897ed4abbefd27f3f17dfaf04ca527003c6c73a6").split(",");

type Simulated = { results: Array<{ status: string; result?: unknown }> };
const simulateCalls = (args: object) => client.simulateCalls(args as never) as unknown as Promise<Simulated>;

/** A plain wallet (no code) that holds at least `min` USDC and some ETH: 0x only quotes a taker that can pay. */
async function usdcHolder(min: bigint): Promise<Address> {
  const head = await client.getBlockNumber();
  const logs = await client.getLogs({ address: USDC, event: TRANSFER, fromBlock: head - BigInt(20), toBlock: head });
  for (const l of logs.reverse()) {
    const w = l.args.to!;
    const [code, bal, eth] = await Promise.all([
      client.getCode({ address: w }),
      client.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [w] }),
      client.getBalance({ address: w }),
    ]);
    if ((!code || code === "0x") && bal >= min && eth > BigInt(10) ** BigInt(15) && w.toLowerCase() !== LAUNCHPAD_TREASURY.toLowerCase()) return w;
  }
  throw new Error("no USDC holder found");
}

type Quote = { dex: string; amountIn: string; platformFee: string; amountOutMinimum: string; tx?: { to: string; data: string; value: string }; allowanceSpender?: string | null };

async function zeroXQuote(taker: Address, pay: "eth" | "usdc", amount: string): Promise<{ token: Address; q: Quote }> {
  for (const token of V4_ONLY) {
    const qs = new URLSearchParams({ token, direction: "buy", amount, decimals: "18", slippageBps: "300", dex: "auto", payAsset: pay, taker });
    const q = (await (await fetch(`${APP}/api/launchpad/quote?${qs}`)).json()) as Quote;
    if (q.dex === "aggregator" && q.tx?.data) return { token: token as Address, q };
  }
  throw new Error("no token routed through 0x right now");
}

const balanceOf = (token: Address, who: Address) => ({ to: token, abi: erc20Abi, functionName: "balanceOf", args: [who] });

describe("a 0x trade from a browser wallet is one transaction that pays the fee", () => {
  it("paid in USDC: approve the TokenManager (if needed) + one order; swap and fee both happen", async () => {
    const user = await usdcHolder(BigInt(2_000_000));
    const { token, q } = await zeroXQuote(user, "usdc", "1");
    const { net, fee } = splitGrossAmount(BigInt(1_000_000), 10);
    expect(q.amountIn).toBe(net.toString()); // 0x is asked for the net, the fee is separate
    expect(q.platformFee).toBe(fee.toString());

    const calls: ContractCall[] = [
      { to: USDC, data: encodeB20ApproveCalldata(q.allowanceSpender as Address, net) },
      buildExternalSwapCall(q.tx!.to as Address, q.tx!.data as `0x${string}`, BigInt(q.tx!.value || "0")),
    ];
    pushFeeSplitCalls(calls, fee, { native: false, token: USDC, creator: null, payer: user, inviter: null });
    const zap = await wrapSwapBatchForBrowserWallet(client as never, user, calls);
    expect(zap).not.toBeNull();
    expect(zap!.calls.length).toBeLessThanOrEqual(2);

    const r = await simulateCalls({
      account: user,
      calls: [...zap!.calls.map((c) => ({ to: c.to, data: c.data, value: c.value, gas: c.gas })), balanceOf(token, user), balanceOf(USDC, LAUNCHPAD_TREASURY)],
    });
    const before = await simulateCalls({ account: user, calls: [balanceOf(token, user), balanceOf(USDC, LAUNCHPAD_TREASURY)] });
    expect(r.results.map((x) => x.status).every((s) => s === "success")).toBe(true);
    const got = (r.results.at(-2)!.result as bigint) - (before.results[0]!.result as bigint);
    expect(got >= BigInt(q.amountOutMinimum)).toBe(true);
    expect((r.results.at(-1)!.result as bigint) - (before.results[1]!.result as bigint)).toBe(fee);
  });

  it("paid in ETH: one order, no approval", async () => {
    const user = await usdcHolder(BigInt(0));
    const gross = BigInt(10) ** BigInt(14); // 0.0001 ETH
    const { token, q } = await zeroXQuote(user, "eth", "0.0001");
    const { net, fee } = splitGrossAmount(gross, 10);
    expect(q.amountIn).toBe(net.toString());

    const calls: ContractCall[] = [buildExternalSwapCall(q.tx!.to as Address, q.tx!.data as `0x${string}`, BigInt(q.tx!.value || "0"))];
    pushFeeSplitCalls(calls, fee, { native: true, token, creator: null, payer: user, inviter: null });
    const zap = await wrapSwapBatchForBrowserWallet(client as never, user, calls);
    expect(zap!.calls).toHaveLength(1);

    const ethOf = { to: "0xcA11bde05977b3631167028862bE2a173976CA11" as Address, abi: [parseAbiItem("function getEthBalance(address) view returns (uint256)")], functionName: "getEthBalance", args: [LAUNCHPAD_TREASURY] };
    const before = await simulateCalls({ account: user, calls: [balanceOf(token, user), ethOf] });
    const r = await simulateCalls({
      account: user,
      calls: [...zap!.calls.map((c) => ({ to: c.to, data: c.data, value: c.value, gas: c.gas })), balanceOf(token, user), ethOf],
    });
    expect(r.results.map((x) => x.status).every((s) => s === "success")).toBe(true);
    expect((r.results.at(-2)!.result as bigint) - (before.results[0]!.result as bigint) >= BigInt(q.amountOutMinimum)).toBe(true);
    expect((r.results.at(-1)!.result as bigint) - (before.results[1]!.result as bigint)).toBe(fee);
  });
});
