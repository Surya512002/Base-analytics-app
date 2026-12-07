import type { LaunchedToken } from "@/lib/launchpad/types";
import type { TokenMarketSummary } from "@/lib/launchpad/dexscreener";

/** Minimum pool liquidity (USD) to list a token in explore rails / swap catalog. */
export const MIN_TRADABLE_LIQUIDITY_USD = 1_000;

export function marketFor(
  token: LaunchedToken,
  markets: Record<string, TokenMarketSummary>
): TokenMarketSummary | undefined {
  return markets[token.address.toLowerCase()];
}

/**
 * Token has a live pool on Base with enough liquidity to swap in-app.
 * Routing scans Uniswap V3, Aerodrome, Slipstream, and Aerodrome USDC
 * hops automatically. Tokens listed here have live DexScreener pools.
 */
export function isTradableListing(
  token: LaunchedToken,
  markets: Record<string, TokenMarketSummary>
): boolean {
  const m = marketFor(token, markets);
  if (!m?.hasPool) return false;
  if ((m.liquidityUsd ?? 0) < MIN_TRADABLE_LIQUIDITY_USD) return false;
  return true;
}
