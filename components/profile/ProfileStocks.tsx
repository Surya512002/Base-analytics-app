"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ChevronRight, PieChart } from "lucide-react";
import { useWalletHoldings } from "@/hooks/useWalletHoldings";
import { useCostBasis } from "@/hooks/useCostBasis";
import { HoldingCost } from "@/components/stocks/CostNotes";
import ShareGain, { SharePortfolio } from "@/components/stocks/ShareGain";
import FirstBuy from "@/components/stocks/FirstBuy";
import { BASE_OFFICIAL_STOCKS } from "@/lib/stocks/base-verified";
import { MY_STOCKS_HREF } from "@/lib/constants/destinations";

const SYMBOLS = new Map(BASE_OFFICIAL_STOCKS.map((s) => [s.address.toLowerCase(), s.symbol]));
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * The owner's stocks at the top of their profile: what they hold, what each made, and a Share button on
 * each, so sharing (and earning from invites) is one tap away. The full Holdings page keeps the mix,
 * rebalancing, borrowing and trade history.
 */
export default function ProfileStocks({ wallet, bare = false }: { wallet: string; /** Inside another card: no frame of its own. */ bare?: boolean }) {
  const holdings = useWalletHoldings(wallet);
  const cost = useCostBasis(wallet);
  const stocks = useMemo(
    () =>
      holdings.allTokens
        .filter((t) => t.address && !t.isSpam && t.balanceNumber > 0 && SYMBOLS.has(t.address.toLowerCase()))
        .map((t) => ({ symbol: SYMBOLS.get(t.address!.toLowerCase())!, address: t.address!, balance: t.balanceNumber, price: t.priceUsd, valueUsd: t.usdValue }))
        .sort((a, b) => b.valueUsd - a.valueUsd),
    [holdings.allTokens]
  );
  const total = stocks.reduce((s, h) => s + h.valueUsd, 0);
  const unread = !holdings.loading && holdings.lastUpdated == null;

  if (!holdings.loading && !unread && stocks.length === 0) return <FirstBuy />;

  return (
    <section aria-label="Your stocks" className={`space-y-3 ${bare ? "" : "rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5"}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
            <PieChart size={16} aria-hidden className="text-[var(--brand-text)]" /> Your stocks
          </h2>
          <p className="text-xs text-[var(--ink-muted)] tabular-nums">
            {holdings.loading && stocks.length === 0
              ? "Reading your wallet…"
              : unread
                ? "— Couldn't read your wallet just now."
                : `${stocks.length} stock${stocks.length === 1 ? "" : "s"} · ${usd(total)}`}
          </p>
          {stocks.length > 0 && <SharePortfolio wallet={wallet} cost={cost} holdings={stocks} />}
        </div>
        <Link href={MY_STOCKS_HREF} className="inline-flex min-h-11 shrink-0 items-center gap-1 text-xs font-bold text-[var(--brand-text)]">
          All holdings <ChevronRight size={14} aria-hidden />
        </Link>
      </div>
      {stocks.length > 0 && (
        <ul className="divide-y divide-[var(--border-subtle)]">
          {stocks.slice(0, 6).map((h) => (
            <li key={h.address} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block text-sm font-black text-[var(--ink)]">{h.symbol}</span>
                <HoldingCost cost={cost} token={h.address} qty={h.balance} priceUsd={h.price} />
                <ShareGain wallet={wallet} cost={cost} token={h.address} held={h.balance} priceUsd={h.price} />
              </span>
              <span className="shrink-0 text-right text-sm font-bold tabular-nums text-[var(--ink)]">{h.price ? usd(h.valueUsd) : "—"}</span>
            </li>
          ))}
        </ul>
      )}
      {stocks.length > 6 && (
        <Link href={MY_STOCKS_HREF} className="block min-h-11 py-3 text-center text-xs font-bold text-[var(--brand-text)]">
          See all {stocks.length} stocks
        </Link>
      )}
    </section>
  );
}
