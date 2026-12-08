"use client";

import { useMemo, useState } from "react";
import { Download, History, Loader2 } from "lucide-react";
import type { CostBasisState } from "@/hooks/useCostBasis";
import { BASE_OFFICIAL_STOCKS } from "@/lib/stocks/base-verified";
import { SIDE_LABEL, historyCsv, tradeHistory } from "@/lib/stocks/trade-history";
import { ShareSale } from "@/components/stocks/ShareGain";

const SHOWN = 8;
const SYMBOLS = new Map(BASE_OFFICIAL_STOCKS.map((s) => [s.address.toLowerCase(), s.symbol]));
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const signed = (n: number) => (Math.abs(n) < 0.005 ? "under $0.01" : `${n >= 0 ? "+" : "−"}${usd(Math.abs(n))}`);
const tone = (n: number) => (n >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600 dark:text-rose-400");
const card = "space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5";

/** Every stock this wallet bought or sold, what each sale made or lost, and the same as a file. */
export default function TradeHistory({ cost, wallet }: { cost: CostBasisState | null; wallet?: string | null }) {
  const [all, setAll] = useState(false);
  const history = useMemo(() => (cost?.status === "ready" ? tradeHistory(cost.positions, (t) => SYMBOLS.get(t)) : null), [cost]);
  if (!cost || history?.rows.length === 0) return null;

  const download = () => {
    const url = URL.createObjectURL(new Blob([historyCsv(history!.rows)], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "stock-trades.csv" });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section aria-label="Trade history" className={card}>
      <h3 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
        <History size={15} aria-hidden /> Trade history
      </h3>
      {!history ? (
        <p role="status" className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
          {cost.status === "loading" ? (
            <>
              <Loader2 size={13} aria-hidden className="animate-spin" /> Reading your trades from Base…
            </>
          ) : cost.status === "too-long" ? (
            "— This wallet's history is too long to read in full."
          ) : (
            "— Couldn't read your trades just now. Refresh to try again."
          )}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[var(--ink-muted)] tabular-nums">
              Profit or loss from sales:{" "}
              <strong className={`text-sm ${history.countedSales ? tone(history.realizedUsd) : "text-[var(--ink)]"}`}>{history.countedSales ? signed(history.realizedUsd) : "—"}</strong>
              <span className="block">
                {history.countedSales} sale{history.countedSales === 1 ? "" : "s"} for USDC counted
                {history.uncountedSales > 0 && ` · ${history.uncountedSales} left out (cost not known)`} · network fees not included
              </span>
            </p>
            <button type="button" onClick={download} className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--brand)] px-3.5 text-xs font-bold text-[var(--brand-text)]">
              <Download size={13} aria-hidden /> Download CSV
            </button>
          </div>
          <ul className="divide-y divide-[var(--border-subtle)] text-xs tabular-nums">
            {(all ? history.rows : history.rows.slice(0, SHOWN)).map((r) => (
              <li key={`${r.hash}-${r.symbol}`} className="flex items-start justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block font-bold text-[var(--ink)]">
                    {SIDE_LABEL[r.side]} {r.qty < 0.0001 ? "under 0.0001" : r.qty.toLocaleString("en-US", { maximumFractionDigits: 4 })} {r.symbol}
                  </span>
                  <a href={`https://basescan.org/tx/${r.hash}`} target="_blank" rel="noreferrer" className="inline-block py-1 text-[11px] text-[var(--ink-muted)] underline">
                    {r.time ? new Date(r.time).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }) : "View on BaseScan"}
                  </a>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-[var(--ink)]">{r.usd == null ? "—" : usd(r.usd)}</span>
                  {r.side === "sell" && <span className={`block text-[11px] font-bold ${r.gainUsd == null ? "text-[var(--ink-muted)]" : tone(r.gainUsd)}`}>{r.gainUsd == null ? "profit —" : signed(r.gainUsd)}</span>}
                  {r.side === "sell" && wallet && <ShareSale wallet={wallet} token={r.token} hash={r.hash} usd={r.usd} gainUsd={r.gainUsd} />}
                </span>
              </li>
            ))}
          </ul>
          {history.rows.length > SHOWN && (
            <button type="button" onClick={() => setAll((v) => !v)} className="min-h-11 w-full cursor-pointer text-xs font-bold text-[var(--brand-text)]">
              {all ? "Show fewer" : `Show all ${history.rows.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
