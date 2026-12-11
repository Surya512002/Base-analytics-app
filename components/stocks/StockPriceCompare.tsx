"use client";

import { WIDE_GAP_PCT, gapText, referenceGap, type Reference } from "@/lib/markets/reference-gap";
import { ageText } from "@/lib/stocks/chainlink-reference";
import { getEquityMarketStatus } from "@/lib/stocks/nav-tracker";
import { formatPrice } from "@/components/trade/CandleChart";

const SESSION_LABEL = { regular: "Open", pre: "Pre-market", after: "After hours", overnight: "Overnight", closed: "Closed" } as const;

const money = (p: number | null | undefined) => (p == null || !(p > 0) ? "—" : `$${formatPrice(p)}`);

/**
 * The three things people mix up on a stock token, side by side: the price you trade at here,
 * the real stock's price (Chainlink), and whether the US market is trading right now.
 */
export default function StockPriceCompare({
  symbol,
  priceUsd,
  reference,
  className = "",
  statusOnly = false,
}: {
  /** Only the market status and the gap sentence: the chart's price legend shows the prices. */
  statusOnly?: boolean;
  symbol: string;
  priceUsd: number | null | undefined;
  reference: Reference | undefined;
  className?: string;
}) {
  const market = getEquityMarketStatus();
  const open = market.session === "regular";
  const gap = referenceGap(priceUsd ?? null, reference);
  const wide = gap != null && Math.abs(gap) >= WIDE_GAP_PCT;

  return (
    <section aria-label={`${symbol} prices`} className={`@container rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-3 text-xs ${className}`}>
      <dl className={statusOnly ? "flex flex-wrap items-center gap-x-4 gap-y-1" : "grid grid-cols-2 gap-2 @sm:grid-cols-3"}>
        {!statusOnly && (
        <>
        <div>
          <dt className="text-[var(--ink-muted)]">Price on Base</dt>
          <dd className="text-sm font-bold tabular-nums text-[var(--ink)]">{money(priceUsd)}</dd>
          <dd className="text-[11px] text-[var(--ink-muted)]">What you trade at, 24/7</dd>
        </div>
        <div>
          <dt className="text-[var(--ink-muted)]">Stock market price</dt>
          <dd className="text-sm font-bold tabular-nums text-[var(--ink)]">{money(reference?.price)}</dd>
          <dd className="text-[11px] text-[var(--ink-muted)]">{reference ? `Chainlink, ${ageText(reference.updatedAt)}` : "Chainlink"}</dd>
        </div>
        </>
        )}
        <div>
          <dt className="text-[var(--ink-muted)]">US market</dt>
          <dd className="flex items-center gap-1.5 text-sm font-bold text-[var(--ink)]" title={market.statusText}>
            <span aria-hidden className={`h-2 w-2 rounded-full ${open ? "bg-emerald-500" : market.session === "closed" ? "bg-[var(--ink-dim)]" : "bg-amber-500"}`} />
            {SESSION_LABEL[market.session]}
          </dd>
          <dd className="text-[11px] text-[var(--ink-muted)]">{market.nextSessionText}</dd>
        </div>
      </dl>
      <p className={`mt-2 ${wide ? "font-bold text-amber-700 dark:text-amber-300" : "text-[var(--ink-muted)]"}`}>
        {gap != null
          ? `Base price is ${gapText(gap)} the stock market price.`
          : reference
            ? "The stock market price is too old to compare with."
            : "No Chainlink price for this stock, so there is nothing to compare with."}
        {!open && " The stock market isn't in regular hours, so the two can drift apart until it opens."}
      </p>
    </section>
  );
}
