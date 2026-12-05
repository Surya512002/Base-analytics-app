/** How far an on-chain stock price sits from the stock's Chainlink price. Pure. */

export type Reference = { price: number; updatedAt: number };

/** Older than a long weekend, the feed says nothing useful about today. */
export const REFERENCE_MAX_AGE_SEC = 4 * 86_400;
/** From this size the gap is worth a warning colour. */
export const WIDE_GAP_PCT = 2;

export function referenceGap(price: number | null, ref: Reference | undefined, nowSec = Math.floor(Date.now() / 1000)): number | null {
  if (!price || price <= 0 || !ref || ref.price <= 0 || nowSec - ref.updatedAt > REFERENCE_MAX_AGE_SEC) return null;
  return ((price - ref.price) / ref.price) * 100;
}

export const gapText = (pct: number) => (Math.abs(pct) < 0.05 ? "level with" : `${Math.abs(pct).toFixed(1)}% ${pct > 0 ? "above" : "below"}`);
