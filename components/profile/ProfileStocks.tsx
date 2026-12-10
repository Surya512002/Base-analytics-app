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
import { MY_STOCKS_HREF, SELL_MANY_HREF } from "@/lib/constants/destinations";
import ProfileBox, { CELL, CELLS, PILL } from "./ProfileBox";
import TokenLogo from "@/components/ui/TokenLogo";

const SYMBOLS = new Map(BASE_OFFICIAL_STOCKS.map((s) => [s.address.toLowerCase(), s.symbol]));
export const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
/** Tiles shown before "All holdings" takes over. */
const MAX_TILES = 8;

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
 * The owner's stocks in one box: each stock is a cell with what it is worth, what it made and a Share button,
 * so sharing (and earning from invites) is one tap away. All holdings opens the mix, borrowing and history.
 */
export default function ProfileStocks({ data }: { data: ProfileStocksData }) {
  const { wallet, stocks, cost, total, loading, unread } = data;
  if (!loading && !unread && stocks.length === 0) return <FirstBuy />;
  const count = stocks.length;
  const shown = Math.min(count, MAX_TILES);
  const note = loading && count === 0 ? "Reading your wallet…" : unread ? "— Couldn't read your wallet just now." : `${count} stock${count === 1 ? "" : "s"} · ${usd(total)}`;
  return (
    <ProfileBox
      title="Your stocks"
      note={note}
      actions={
        <>
          {count > 0 && <SharePortfolio wallet={wallet} cost={cost} holdings={stocks} />}
          {count > 1 && <Link href={SELL_MANY_HREF} className={PILL}>Sell many</Link>}
          <Link href={MY_STOCKS_HREF} className={PILL}>
            {count > MAX_TILES ? `All ${count} stocks` : "All holdings"} <ChevronRight size={14} aria-hidden />
          </Link>
        </>
      }
    >
      <ul className={`${CELLS} grid-cols-2 lg:grid-cols-4`}>
        {loading && count === 0
          ? [0, 1, 2, 3].map((i) => <li key={i} aria-hidden className={`${CELL} h-24 animate-pulse`} />)
          : stocks.slice(0, MAX_TILES).map((h) => (
              <li key={h.address} className={CELL}>
                <span className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-base font-black text-[var(--ink)]">
                    <TokenLogo address={h.address} symbol={h.symbol} size={28} alt="" />
                    {h.symbol}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-[var(--ink)]">{h.price ? usd(h.valueUsd) : "—"}</span>
                </span>
                <HoldingCost cost={cost} token={h.address} qty={h.balance} priceUsd={h.price} />
                <span className="mt-auto">
                  <ShareGain wallet={wallet} cost={cost} token={h.address} held={h.balance} priceUsd={h.price} />
                </span>
              </li>
            ))}
        {/* Fill the last row on wide screens so the hairline grid has no hole. */}
        {shown > 0 &&
          Array.from({ length: (4 - (shown % 4)) % 4 }, (_, i) => <li key={`pad${i}`} aria-hidden className={`${CELL} hidden lg:flex`} />)}
      </ul>
    </ProfileBox>
  );
}
