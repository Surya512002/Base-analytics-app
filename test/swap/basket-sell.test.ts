import { describe, expect, it } from "vitest";
import { decodeFunctionData, erc20Abi, parseAbi, type Address } from "viem";
import { allowanceKey, buildBasketSellCalls, sellSteps, SELL_STEP_SIZE, type SellLeg } from "@/lib/swap/basket-sell";
import { WETH_BASE } from "@/lib/launchpad/uniswap";
import { buildSwapZapOrder } from "@/lib/swap/zap-batch";
import { SLIPSTREAM_V2_ROUTER } from "@/lib/launchpad/slipstream";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { assertTrustedApprovals } from "@/lib/security/trusted-spenders";
import { assertBuilderAttribution, finalizeAppTransactionBatch, stripBuilderSuffix } from "@/lib/utils/tx";
import type { SwapQuoteResponse } from "@/lib/api/launchpad-client";

const SELLER = "0x1111111111111111111111111111111111111111" as Address;
const router = parseAbi([
  "function exactInputSingle((address tokenIn,address tokenOut,int24 tickSpacing,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)",
]);

const leg = (symbol: string, tail: string, amount: bigint, net: bigint, extra: Partial<SwapQuoteResponse> = {}): SellLeg => ({
  symbol,
  token: `0xb2000000000000000000000000000000000000${tail}` as Address,
  amount,
  quote: { hasLiquidity: true, dex: "slipstream", router: SLIPSTREAM_V2_ROUTER, slipstreamTickSpacing: 10, amountIn: net.toString(), amountOut: "1500000", amountOutMinimum: "1485000", tokenIn: "", tokenOut: USDC_BASE, ...extra },
});
// 1,000,000 and 500,000 base units with the 0.1% fee taken off.
const legs = [leg("NVDAc", "01", BigInt(1_000_000), BigInt(999_000)), leg("AAPLc", "02", BigInt(500_000), BigInt(499_500))];
const args = (c: { data: `0x${string}` }) => decodeFunctionData({ abi: erc20Abi, data: stripBuilderSuffix(c.data) }).args;

const slipRouter = parseAbi([
  "function multicall(bytes[] data) payable returns (bytes[])",
  "function exactInputSingle((address tokenIn,address tokenOut,int24 tickSpacing,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns (uint256)",
  "function unwrapWETH9(uint256 amountMinimum,address recipient) payable",
]);

describe("selling several stocks in one go", () => {
  it("per stock: approves its router, swaps it to USDC for the seller, and pays the fee in the stock", () => {
    const plan = buildBasketSellCalls(SELLER, legs);
    if (!plan.ok) throw new Error(plan.error);
    expect(plan.calls).toHaveLength(6);
    expect(plan.minOut).toBe(BigInt(2_970_000));
    for (const [i, l] of legs.entries()) {
      const [approve, swap, fee] = plan.calls.slice(i * 3, i * 3 + 3);
      expect(approve!.to.toLowerCase()).toBe(l.token);
      expect(args(approve!)).toEqual([SLIPSTREAM_V2_ROUTER, BigInt(l.quote.amountIn)]);
      const s = decodeFunctionData({ abi: router, data: stripBuilderSuffix(swap!.data) }).args[0];
      expect([s.tokenIn.toLowerCase(), s.tokenOut, s.recipient, s.amountIn, s.amountOutMinimum]).toEqual([l.token, USDC_BASE, SELLER, BigInt(l.quote.amountIn), BigInt(1_485_000)]);
      expect(fee!.to.toLowerCase()).toBe(l.token);
      expect(args(fee!)).toEqual([LAUNCHPAD_TREASURY, l.amount - BigInt(l.quote.amountIn)]);
    }
    assertTrustedApprovals(plan.calls);
    assertBuilderAttribution(finalizeAppTransactionBatch(plan.calls));
  });

  it("fits one browser-wallet order that pulls exactly what is sold of each stock", () => {
    const plan = buildBasketSellCalls(SELLER, legs);
    if (!plan.ok) throw new Error(plan.error);
    const built = buildSwapZapOrder(SELLER, plan.calls)!;
    expect(built.swaps).toBe(2);
    expect(built.inputs.map((i) => [i.token.toLowerCase(), i.amount])).toEqual(legs.map((l) => [l.token, l.amount]));
    // Each swap step lets the router take the stocks approved to it.
    expect(built.route.filter((s) => s.target === SLIPSTREAM_V2_ROUTER).every((s) => s.tokens.length === 2)).toBe(true);
  });

  it("gives the inviter half of each fee", () => {
    const friend = "0x3333333333333333333333333333333333333333";
    const plan = buildBasketSellCalls(SELLER, [legs[0]!], new Map(), friend);
    if (!plan.ok) throw new Error(plan.error);
    expect(plan.calls.slice(2).map(args)).toEqual([[LAUNCHPAD_TREASURY, BigInt(500)], [friend, BigInt(500)]]);
  });

  it("skips an approval that is already in place", () => {
    const plan = buildBasketSellCalls(SELLER, legs, new Map([[allowanceKey(legs[0]!.token, SLIPSTREAM_V2_ROUTER), BigInt(999_000)]]));
    expect(plan.ok && plan.calls.length).toBe(5);
  });

  it("sends nothing when any stock is unsafe or its quote is out of date", () => {
    expect(buildBasketSellCalls(SELLER, [])).toMatchObject({ ok: false });
    expect(buildBasketSellCalls(SELLER, [legs[0]!, leg("X", "03", BigInt(10), BigInt(9), { hasLiquidity: false })])).toMatchObject({ ok: false });
    expect(buildBasketSellCalls(SELLER, [leg("X", "03", BigInt(1000), BigInt(999), { dex: "aggregator" })])).toMatchObject({ ok: false });
    expect(buildBasketSellCalls(SELLER, [leg("X", "03", BigInt(1000), BigInt(999), { router: "0x00000000000000000000000000000000000000bb" })])).toMatchObject({ ok: false });
    // A quote for a different amount, or with no minimum, is stale.
    expect(buildBasketSellCalls(SELLER, [leg("X", "03", BigInt(1000), BigInt(990))])).toMatchObject({ ok: false });
    expect(buildBasketSellCalls(SELLER, [leg("X", "03", BigInt(1000), BigInt(999), { amountOutMinimum: "0" })])).toMatchObject({ ok: false });
  });

  it("pays real ETH: each swap ends in WETH held by the router, unwrapped to the seller", () => {
    const plan = buildBasketSellCalls(SELLER, legs, new Map(), null, "eth");
    if (!plan.ok) throw new Error(plan.error);
    for (const i of [1, 4]) {
      const inner = decodeFunctionData({ abi: slipRouter, data: stripBuilderSuffix(plan.calls[i]!.data) });
      expect(inner.functionName).toBe("multicall");
      const [swap, unwrap] = (inner.args[0] as readonly `0x${string}`[]).map((d) => decodeFunctionData({ abi: slipRouter, data: d }));
      const p = swap!.args[0] as { tokenOut: string; recipient: string; amountOutMinimum: bigint };
      expect([p.tokenOut, p.recipient.toLowerCase() === SELLER.toLowerCase(), p.amountOutMinimum]).toEqual([WETH_BASE, false, BigInt(1_485_000)]);
      expect(unwrap!.functionName).toBe("unwrapWETH9");
      expect(unwrap!.args).toEqual([BigInt(1_485_000), SELLER]);
    }
    expect(plan.minOut).toBe(BigInt(2_970_000));
    assertTrustedApprovals(plan.calls);
    // A browser wallet's one-step order still pulls exactly what is sold.
    expect(buildSwapZapOrder(SELLER, plan.calls)!.inputs.map((i) => i.amount)).toEqual(legs.map((l) => l.amount));
  });

  it("refuses to sell the payout token for itself, or the same token twice", () => {
    const usdc = { ...leg("USDC", "aa", BigInt(1000), BigInt(999)), token: USDC_BASE as Address };
    expect(buildBasketSellCalls(SELLER, [usdc])).toMatchObject({ ok: false });
    expect(buildBasketSellCalls(SELLER, [{ ...usdc, token: WETH_BASE as Address }], new Map(), null, "eth")).toMatchObject({ ok: false });
    expect(buildBasketSellCalls(SELLER, [legs[0]!, legs[0]!])).toMatchObject({ ok: false });
  });
});

describe("selling many tokens with a wallet that signs batches", () => {
  const sizes = (n: number) => sellSteps(Array.from({ length: n }, (_, i) => i)).map((s) => s.length);
  it("uses one step up to the size Coinbase Wallet accepted, then even steps", () => {
    expect(SELL_STEP_SIZE).toBe(4);
    expect(sizes(1)).toEqual([1]);
    expect(sizes(4)).toEqual([4]);
    expect(sizes(5)).toEqual([3, 2]);
    expect(sizes(9)).toEqual([3, 3, 3]);
    expect(sizes(14)).toEqual([4, 4, 3, 3]);
  });
  it("keeps every token exactly once, in order", () => {
    const legs = Array.from({ length: 11 }, (_, i) => i);
    expect(sellSteps(legs).flat()).toEqual(legs);
    expect(sellSteps([])).toEqual([]);
  });
});
