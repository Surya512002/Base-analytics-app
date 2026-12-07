"use client";

import { useState, type ReactNode } from "react";
import { ExternalLink, Sprout } from "lucide-react";
import type { NormalizedMarket } from "@/lib/lending/discovery/types";
import { averageLabel, earnChoices, groupMarketsByStock, yearlyEarnings } from "@/lib/lending/stock-market-groups";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Largest holdings shown before "Show all", so a big wallet doesn't push the page down. */
const FIRST_HOLDINGS = 5;

type Choice = ReturnType<typeof earnChoices>[number];

/** A pool's rate is a day or so of fees stretched over a year, so it is never turned into dollars. */
const jumpy = (m: Choice) => m.kind === "lp";

function how(m: Choice): string {
  const kind =
    m.kind === "lp"
      ? "Liquidity pool: needs a second token too, and can end worth less than just holding"
      : m.strategy
        ? "Managed strategy: can lose money"
        : m.rewardsOnly
          ? "Deposit the stock; the rate is a reward campaign that can end"
          : "Deposit the stock";
  return [kind, averageLabel(m.average), jumpy(m) ? "rate changes too much to show in dollars" : null].filter(Boolean).join(" · ");
}

/** Venues the app deposits into open the stock's page; the rest open on their own site. */
function Open({ market, onOpen, className, children }: { market: Choice; onOpen: () => void; className: string; children: ReactNode }) {
  return market.externalOnly ? (
    <a href={market.sourceLink} target="_blank" rel="noopener noreferrer" className={className}>
      {children} <ExternalLink size={10} aria-hidden className="inline" />
    </a>
  ) : (
    <button type="button" onClick={onOpen} className={`cursor-pointer ${className}`}>
      {children}
    </button>
  );
}

/** Each stock in the wallet with the simplest way to earn on it first, in dollars a year at today's rate. */
export default function WhatStocksEarn({
  holdings,
  markets,
  onOpenStock,
}: {
  holdings: Array<{ symbol: string; address: string; walletUsd: number }>;
  /** Live markets only; empty while they are still being read. */
  markets: NormalizedMarket[];
  onOpenStock: (symbol: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const byAddress = new Map(groupMarketsByStock(markets, 1000).map((g) => [g.address.toLowerCase(), g]));
  const rows = holdings
    .map((h) => {
      const found = byAddress.get(h.address.toLowerCase())?.markets ?? [];
      const [first, ...rest] = earnChoices(found);
      const leftOut = found.some((m) => m.kind !== "borrow" && m.supplyApy > 0);
      return { ...h, first, leftOut, higher: first ? rest.filter((m) => m.supplyApy > first.supplyApy) : [] };
    })
    .sort((a, b) => b.walletUsd - a.walletUsd);
  // Pools stay out of the total: they need a second token and their rate is a day or so of fees.
  const total = rows.reduce((sum, r) => sum + (r.first && r.first.kind !== "lp" ? yearlyEarnings(r.walletUsd, r.first.supplyApy) : 0), 0);
  const perYear = (valueUsd: number, m: Choice) => (!jumpy(m) && valueUsd > 0 ? `about ${usd(yearlyEarnings(valueUsd, m.supplyApy))} a year` : "—");

  return (
    <section aria-label="What your stocks can earn" className="space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 text-xs text-[var(--ink-muted)] sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
          <Sprout size={16} aria-hidden className="text-[var(--brand-text)]" /> What your stocks can earn
        </h3>
        {total > 0 && <span className="font-black tabular-nums text-[var(--ink)]">about {usd(total)} a year without pools</span>}
      </div>
      <p>Wallet balances at today&apos;s rates, simplest option first. Rates change daily and nothing here is guaranteed.</p>
      {markets.length === 0 ? (
        <p role="status" className="font-bold">Reading today&apos;s rates…</p>
      ) : (
        <ul className="divide-y divide-[var(--border-subtle)]">
          {(showAll ? rows : rows.slice(0, FIRST_HOLDINGS)).map((r) => (
            <li key={r.address} className="space-y-1 py-2.5">
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-sm font-black text-[var(--ink)]">
                    {r.symbol} <span className="text-[11px] font-bold text-[var(--ink-muted)]">{r.walletUsd > 0 ? `${usd(r.walletUsd)} in wallet` : "—"}</span>
                  </span>
                  {r.first ? (
                    <>
                      <Open market={r.first} onOpen={() => onOpenStock(r.symbol)} className="inline-flex min-h-8 items-center gap-1 text-left font-bold text-[var(--brand-text)] hover:underline">
                        {r.first.venue} · {r.first.supplyApy.toFixed(2)}%
                      </Open>
                      <span className="block text-[11px]">{how(r.first)}</span>
                    </>
                  ) : (
                    r.leftOut ? (
                      <button type="button" onClick={() => onOpenStock(r.symbol)} className="block min-h-8 cursor-pointer text-left hover:underline">
                        Only small pools right now, too small to suggest. <strong className="text-[var(--brand-text)]">See them</strong>
                      </button>
                    ) : (
                      <span className="block">No earning market for it right now.</span>
                    )
                  )}
                </span>
                {r.first && <span className="shrink-0 text-right font-black tabular-nums text-emerald-700 dark:text-emerald-300">{perYear(r.walletUsd, r.first)}</span>}
              </div>
              {r.higher.map((m) => (
                <div key={m.marketId} className="flex items-start justify-between gap-3 border-l-2 border-[var(--border-subtle)] pl-2 text-[11px]">
                  <span className="min-w-0">
                    <Open market={m} onOpen={() => onOpenStock(r.symbol)} className="text-left font-bold text-[var(--ink)] hover:underline">
                      Higher: {m.venue} · {m.supplyApy.toFixed(2)}%
                    </Open>
                    <span className="block">{how(m)}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{perYear(r.walletUsd, m)}</span>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
      {!showAll && markets.length > 0 && rows.length > FIRST_HOLDINGS && (
        <button type="button" onClick={() => setShowAll(true)} className="mx-auto flex min-h-11 cursor-pointer items-center rounded-xl border border-[var(--border-subtle)] px-5 text-sm font-bold text-[var(--brand-text)] hover:border-[var(--brand)]">
          Show all {rows.length} holdings
        </button>
      )}
    </section>
  );
}
