/** What a stock buy would return if sold straight back: the plain test for a thin pool. No I/O. */

/** Dollar size the stock list is measured at. */
export const SELL_BACK_PROBE_USD = 20;
/** From here a buyer is warned. */
export const THIN_LOSS_PCT = 3;
/** From here a buyer has to accept the loss before buying. */
export const VERY_THIN_LOSS_PCT = 10;

export type ThinLevel = "unknown" | "ok" | "thin" | "very-thin";

/** Percent of the money lost by buying and selling straight back. Null when either side is unknown. */
export function sellBackLossPct(spentUsd: number | null, backUsd: number | null): number | null {
  if (spentUsd == null || backUsd == null || !(spentUsd > 0) || !(backUsd >= 0)) return null;
  return Math.max(0, (1 - backUsd / spentUsd) * 100);
}

export function thinLevel(lossPct: number | null | undefined): ThinLevel {
  if (lossPct == null || !Number.isFinite(lossPct)) return "unknown";
  if (lossPct >= VERY_THIN_LOSS_PCT) return "very-thin";
  return lossPct >= THIN_LOSS_PCT ? "thin" : "ok";
}

export const THIN_BADGE: Record<ThinLevel, string> = {
  unknown: "text-[var(--ink-muted)] bg-[var(--surface-2)] border-[var(--border-subtle)]",
  ok: "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/20",
  thin: "text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30",
  "very-thin": "text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30",
};

export function sellBackLabel(lossPct: number | null | undefined): string {
  const level = thinLevel(lossPct);
  if (level === "unknown") return "—";
  const pct = `${lossPct! < 10 ? lossPct!.toFixed(1) : Math.round(lossPct!)}%`;
  return level === "ok" ? pct : `${level === "thin" ? "Thin" : "Very thin"} · ${pct}`;
}
