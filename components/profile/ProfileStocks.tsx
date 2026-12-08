"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useWalletHoldings } from "@/hooks/useWalletHoldings";
import { useCostBasis } from "@/hooks/useCostBasis";
import { HoldingCost } from "@/components/stocks/CostNotes";
import ShareGain, { SharePortfolio } from "@/components/stocks/ShareGain";
import FirstBuy from "@/components/stocks/FirstBuy";
import { BASE_OFFICIAL_STOCKS } from "@/lib/stocks/base-verified";
import { MY_STOCKS_HREF } from "@/lib/constants/destinations";

const SYMBOLS = new Map(BASE_OFFICIAL_STOCKS.map((s) => [s.address.toLowerCase(), s.symbol]));
export const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
/** Tiles shown before "All holdings" takes over. */
const MAX_TILES = 7;

/** The stocks a wallet holds, biggest first, read once and shared by the banner and the tiles. */
export function useProfileStocks(wallet: string) {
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
  return {
    wallet,
    stocks,
    cost,
    total: stocks.reduce((s, h) => s + h.valueUsd, 0),
    loading: holdings.loading,
    unread: !holdings.loading && holdings.lastUpdated == null,
  };
}

export type ProfileStocksData = ReturnType<typeof useProfileStocks>;

/**
 * The owner's stocks as a row of tiles across the page: what each is worth, what it made, and a Share
 * button on each, so sharing (and earning from invites) is one tap away. The last tile opens the full
 * Holdings page with the mix, rebalancing, borrowing and trade history.
 */
export default function ProfileStocks({ data }: { data: ProfileStocksData }) {
  const { wallet, stocks, cost, loading, unread } = data;
  if (!loading && !unread && stocks.length === 0) return <FirstBuy />;

  const tile = "flex min-w-0 flex-col gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4";
  return (
    <section aria-label="Your stocks" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-black text-[var(--ink)]">Your stocks</h2>
        {stocks.length > 0 && <SharePortfolio wallet={wallet} cost={cost} holdings={stocks} />}
      </div>
      {unread && <p className="text-xs text-[var(--ink-muted)]">— Couldn&apos;t read your wallet just now.</p>}
      <ul className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
        {loading && stocks.length === 0
          ? [0, 1, 2].map((i) => <li key={i} aria-hidden className={`${tile} h-28 animate-pulse`} />)
          : stocks.slice(0, MAX_TILES).map((h) => (
              <li key={h.address} className={tile}>
                <span className="flex items-baseline justify-between gap-2">
                  <span className="text-base font-black text-[var(--ink)]">{h.symbol}</span>
                  <span className="text-sm font-bold tabular-nums text-[var(--ink)]">{h.price ? usd(h.valueUsd) : "—"}</span>
                </span>
                <HoldingCost cost={cost} token={h.address} qty={h.balance} priceUsd={h.price} />
                <span className="mt-auto">
                  <ShareGain wallet={wallet} cost={cost} token={h.address} held={h.balance} priceUsd={h.price} />
                </span>
              </li>
            ))}
        <li>
          <Link
            href={MY_STOCKS_HREF}
            className={`${tile} h-full justify-center border-dashed transition-colors hover:border-[var(--brand)]`}
          >
            <span className="flex items-center gap-1 text-sm font-black text-[var(--brand-text)]">
              {stocks.length > MAX_TILES ? `All ${stocks.length} stocks` : "All holdings"} <ChevronRight size={14} aria-hidden />
            </span>
            <span className="text-xs text-[var(--ink-muted)]">Mix, borrowing and trade history</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}
