"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sprout } from "lucide-react";
import type { EarnPool } from "@/lib/lending/earn-pools";

const pct = (v: number) => `${v.toLocaleString("en-US", { maximumFractionDigits: v < 10 ? 1 : 0 })}%`;

/**
 * Shown after stocks have been bought: the pools the holder may choose to join. It only links to the Earn
 * page; nothing is deposited from here, and nothing ever moves without the holder's own signature.
 */
export default function EarnWithThis({ symbols }: { symbols: string[] }) {
  const [pools, setPools] = useState<EarnPool[] | null>(null);
  const [failed, setFailed] = useState(false);
  const wanted = symbols.length > 0;

  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    fetch("/api/stocks/earn-pools")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { pools: EarnPool[] }) => alive && setPools(j.pools))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [wanted]);

  if (!wanted) return null;
  const mine = pools?.filter((p) => symbols.includes(p.symbol)) ?? [];

  return (
    <section aria-label="Earn with your stocks" className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-3 text-[13px] text-[var(--ink-muted)]">
      <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
        <Sprout size={16} aria-hidden className="text-[var(--brand-text)]" /> Earn with this (optional)
      </h3>
      <p>
        A pool pairs your stock with USDC and can pay rewards, but if the price moves you can end up with less than if you had just held it. Some stocks also have reward programmes or managed vaults. Nothing moves unless you choose it.
      </p>
      {failed ? (
        <p role="status">Pool rates couldn&apos;t be read just now.</p>
      ) : pools === null ? (
        <p role="status">Reading pool rates…</p>
      ) : mine.length === 0 ? (
        <p>None of these stocks has a large enough pool right now. Holding them is fine.</p>
      ) : (
        <ul className="space-y-1.5">
          {mine.map((p) => (
            <li key={p.symbol} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--surface)] p-2.5">
              <span className="min-w-0">
                <span className="block font-bold text-[var(--ink)]">
                  {p.symbol} + USDC · {pct(p.apy)} a year today
                </span>
                <span className="block text-[11px]">
                  Ranged {pct(p.low)} to {pct(p.high)} over the last {p.readings} daily readings · ${Math.round(p.tvlUsd / 1000).toLocaleString("en-US")}k in the pool. Not guaranteed.
                </span>
              </span>
              <Link href={`/lend?stock=${encodeURIComponent(p.symbol)}`} className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-[var(--brand)] px-3.5 font-bold text-[var(--brand-text)]">
                See the pool
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap gap-x-3">
        {symbols.slice(0, 6).map((s) => (
          <Link key={s} href={`/lend?stock=${encodeURIComponent(s)}`} className="inline-flex min-h-11 items-center font-bold text-[var(--brand-text)] underline">
            All options for {s}
          </Link>
        ))}
      </p>
    </section>
  );
}
