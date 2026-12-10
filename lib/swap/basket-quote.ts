import { fetchSwapQuote, type LaunchDex, type SwapQuoteResponse } from "@/lib/api/launchpad-client";

/** Price of buying one stock with USDC on a direct exchange (baskets don't use the aggregator). */
export async function fetchBasketQuote(p: {
  token: string;
  decimals: number;
  usdc: string;
  slippageBps: number;
  taker?: string | null;
}): Promise<SwapQuoteResponse> {
  const ask = (dex: "auto" | "slipstream") =>
    fetchSwapQuote({ token: p.token, direction: "buy", amount: p.usdc, decimals: p.decimals, slippageBps: p.slippageBps, dex, payAsset: "usdc", taker: p.taker });
  const best = await ask("auto");
  return best.dex === "aggregator" ? ask("slipstream") : best;
}

/** Price of selling `amount` of one token for USDC or ETH on a direct exchange (one-go sales don't use the aggregator). */
export async function fetchSellQuote(p: {
  token: string;
  decimals: number;
  amount: string;
  slippageBps: number;
  taker?: string | null;
  /** What the sale pays out (USDC by default). */
  into?: "usdc" | "eth";
}): Promise<SwapQuoteResponse> {
  const ask = (dex: LaunchDex) =>
    fetchSwapQuote({ token: p.token, direction: "sell", amount: p.amount, decimals: p.decimals, slippageBps: p.slippageBps, dex, receiveAsset: p.into ?? "usdc", taker: p.taker });
  const best = await ask("auto");
  if (best.dex !== "aggregator") return best;
  // A sale in one batch needs a direct exchange route: ask the venues that have one.
  const direct = ([["slipstream", best.slipstreamHasLiquidity], ["uniswap", best.uniswapHasLiquidity], ["aerodrome", best.aerodromeHasLiquidity]] as const).filter(([, has]) => has !== false);
  for (const [dex] of direct) {
    const q = await ask(dex);
    if (q.hasLiquidity && q.dex !== "aggregator") return q;
  }
  return { ...best, hasLiquidity: false, error: best.error ?? "Only sold through an aggregator. Sell it on its own above." };
}
