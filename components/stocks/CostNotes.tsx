import type { CostBasisState } from "@/hooks/useCostBasis";
import { holdingResult, saleResult } from "@/lib/stocks/cost-basis";

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const signed = (gain: number, pct: number) => `${Math.abs(gain) < 0.005 ? "under $0.01" : `${gain >= 0 ? "+" : "−"}${usd(Math.abs(gain))}`} (${gain >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%)`;
const tone = (gain: number) => (gain >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600 dark:text-rose-400");

/** Under a holding: what was paid per token and how far up or down it is now. */
export function HoldingCost({ cost, token, qty, priceUsd }: { cost: CostBasisState | null; token: string; qty: number; priceUsd: number | null }) {
  if (!cost) return null;
  if (cost.status !== "ready") return <span className="block text-[11px] text-[var(--ink-muted)]">Paid {cost.status === "loading" ? "…" : "—"}</span>;
  const r = holdingResult(cost.positions[token.toLowerCase()], qty, priceUsd);
  if (!r) return <span className="block text-[11px] text-[var(--ink-muted)]">Paid —</span>;
  return (
    <span className="block text-[11px] text-[var(--ink-muted)]">
      Paid avg {usd(r.avgPaidUsd)} · <span className={`font-bold ${tone(r.gainUsd)}`}>{signed(r.gainUsd, r.gainPct)}</span>
      {r.partial && ` on ${r.qty.toLocaleString("en-US", { maximumFractionDigits: 4 })} bought with USDC`}
    </span>
  );
}

/** Under a stock sale: the quote on screen against what those tokens cost. */
export function SaleCost({ cost, token, symbol, sellQty, receiveUsd }: { cost: CostBasisState | null; token: string; symbol: string; sellQty: number; receiveUsd: number }) {
  if (!cost) return null;
  const r = cost.status === "ready" ? saleResult(cost.positions[token.toLowerCase()], sellQty, receiveUsd) : null;
  return (
    <p role="status" className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-3 text-xs text-[var(--ink-muted)] tabular-nums">
      {r ? (
        <>
          This {symbol} cost you <strong className="text-[var(--ink)]">{usd(r.costUsd)}</strong>. Selling now returns {usd(receiveUsd)}:{" "}
          <strong className={tone(r.gainUsd)}>
            {r.gainUsd >= 0 ? "profit " : "loss "}
            {signed(r.gainUsd, r.gainPct)}
          </strong>
        </>
      ) : cost.status === "loading" ? (
        "Reading what you paid…"
      ) : cost.status === "failed" ? (
        "Your profit or loss — : the trade history couldn't be read."
      ) : cost.status === "too-long" ? (
        "Your profit or loss — : this wallet's history is too long to read in full."
      ) : (
        `Your profit or loss — : not all of this ${symbol} was bought with USDC from this wallet, so its cost isn't known.`
      )}
    </p>
  );
}
