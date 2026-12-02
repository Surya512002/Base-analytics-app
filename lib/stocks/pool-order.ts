/** Which stocks can actually be traded, and in what order to offer them. Pure. */

/** Below this much pooled liquidity (USD) a stock is flagged as thin. */
export const THIN_POOL_USD = 10_000;

export type PoolStatus = "tradable" | "low_liquidity" | "no_pool";

export function poolStatus(liquidityUsd: number): PoolStatus {
  return liquidityUsd >= THIN_POOL_USD ? "tradable" : liquidityUsd > 0 ? "low_liquidity" : "no_pool";
}

export const POOL_GROUP_TITLES: Record<PoolStatus, string> = {
  tradable: "Ready to trade",
  low_liquidity: "Thin liquidity: expect a worse price",
  no_pool: "No pool yet",
};

/**
 * Deepest pool first, stocks without a pool at the bottom, ties left as they were. A search for an
 * exact symbol or ticker keeps that match on top even when it has no pool.
 */
export function orderByLiquidity<T extends { address: string; symbol: string; underlyingTicker?: string }>(
  list: readonly T[],
  liquidity: (address: string) => number,
  query = ""
): T[] {
  const q = query.trim().toLowerCase();
  const exact = (t: T) => Boolean(q) && (t.symbol.toLowerCase() === q || t.underlyingTicker?.toLowerCase() === q);
  return [...list].sort((a, b) => Number(exact(b)) - Number(exact(a)) || liquidity(b.address.toLowerCase()) - liquidity(a.address.toLowerCase()));
}
