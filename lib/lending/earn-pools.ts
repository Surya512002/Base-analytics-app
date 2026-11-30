/**
 * Pools a stock holder can choose to join to earn. Only reviewed Beefy vaults with real money in them are
 * offered, and never without how far the rate has moved: today's rate alone misleads.
 */
export const MIN_POOL_TVL_USD = 10_000;
const MIN_READINGS = 7;
/** Percent a year. Beefy's history has had readings near 1e38; a series holding one cannot be trusted. */
const MAX_PLAUSIBLE_APY = 10_000;

export interface EarnPool {
  symbol: string;
  /** Yearly rate today, percent. */
  apy: number;
  /** Lowest and highest daily reading over the period, percent. */
  low: number;
  high: number;
  readings: number;
  tvlUsd: number;
}

/** Beefy's daily history rows ({ t, v } with v as a fraction) summarised, or null when too thin to show. */
export function rateRange(rows: unknown): { low: number; high: number; readings: number } | null {
  if (!Array.isArray(rows)) return null;
  const values = rows.map((r) => Number((r as { v?: unknown } | null)?.v) * 100).filter((v) => Number.isFinite(v) && v >= 0);
  if (values.length < MIN_READINGS || values.some((v) => v > MAX_PLAUSIBLE_APY)) return null;
  return { low: Math.min(...values), high: Math.max(...values), readings: values.length };
}

export async function buildEarnPools(
  rates: Record<string, { apy: number; tvl: number }>,
  vaultIds: Record<string, { vaultId: string }>,
  fetchHistory: (vaultId: string) => Promise<unknown>
): Promise<EarnPool[]> {
  const pools = await Promise.all(
    Object.entries(rates)
      .filter(([symbol, r]) => vaultIds[symbol] && r.apy > 0 && r.tvl >= MIN_POOL_TVL_USD)
      .map(async ([symbol, r]) => {
        const range = rateRange(await fetchHistory(vaultIds[symbol]!.vaultId).catch(() => null));
        if (!range) return null;
        return { symbol, apy: r.apy, tvlUsd: r.tvl, readings: range.readings, low: Math.min(range.low, r.apy), high: Math.max(range.high, r.apy) };
      })
  );
  return pools.filter((p): p is EarnPool => p !== null);
}
