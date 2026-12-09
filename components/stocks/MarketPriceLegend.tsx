"use client";

import { useEffect, useState } from "react";
import { formatPrice, PRICE_LINE_COLOR, type PriceLine } from "@/components/trade/CandleChart";
import { referenceGap, type Reference } from "@/lib/markets/reference-gap";
import { ageText } from "@/lib/stocks/chainlink-reference";

/** A Chainlink stock price this recent counts as live (its stock feeds also update outside regular hours). */
const LIVE_REFERENCE_SEC = 2 * 3600;
import type { SessionPrices } from "@/lib/stocks/session-prices";

/** The real stock's session prices, refreshed each minute; null until read or when they can't be read. */
export function useSessionPrices(ticker: string | null | undefined): SessionPrices | null {
  const [read, setRead] = useState<{ ticker: string; prices: SessionPrices | null }>();
  useEffect(() => {
    if (!ticker) return;
    let alive = true;
    const load = () =>
      fetch(`/api/stocks/session-prices?ticker=${encodeURIComponent(ticker)}`)
        .then((r) => r.json() as Promise<{ ok: boolean; prices?: SessionPrices | null }>)
        .then((d) => alive && setRead({ ticker, prices: d.ok ? (d.prices ?? null) : null }))
        .catch(() => alive && setRead({ ticker, prices: null }));
    void load();
    const id = setInterval(() => void load(), 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [ticker]);
  return read && read.ticker === ticker ? read.prices : null;
}

const et = (sec: number) =>
  `${new Date(sec * 1000).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET`;

type Mark = { key: string; label: string; price: number; note: string; tone: PriceLine["tone"] };

/** The stock-market prices worth comparing with the Base price, in the order they are shown. */
function marks(prices: SessionPrices | null, reference: Reference | undefined): Mark[] {
  const out: Mark[] = [];
  if (prices?.regular) {
    out.push(
      prices.regularOpen
        ? { key: "market", label: "Stock market now", price: prices.regular.price, note: "Regular hours", tone: "close" }
        : { key: "close", label: "Last close", price: prices.regular.price, note: et(prices.regular.at), tone: "close" }
    );
  } else if (reference && referenceGap(reference.price, reference) != null) {
    out.push({ key: "chainlink", label: "Stock market", price: reference.price, note: "Chainlink", tone: "close" });
  }
  // Outside regular hours Chainlink keeps pricing the stock, and the gap message compares against it.
  const now = Math.floor(Date.now() / 1000);
  if (prices?.regular && !prices.regularOpen && reference && now - reference.updatedAt <= LIVE_REFERENCE_SEC) {
    out.push({ key: "live", label: "Live stock price", price: reference.price, note: `Chainlink, ${ageText(reference.updatedAt, now)}`, tone: "live" });
  }
  if (prices?.extended) {
    out.push({ key: "extended", label: prices.extended.session === "pre" ? "Pre-market" : "After hours", price: prices.extended.price, note: et(prices.extended.at), tone: "extended" });
  }
  if (prices?.regularOpen && prices.previousClose) {
    out.push({ key: "prev", label: "Previous close", price: prices.previousClose, note: "Yesterday", tone: "info" });
  }
  return out;
}

/** Lines for the chart, one per stock-market price. */
export function marketPriceLines(prices: SessionPrices | null, reference: Reference | undefined): PriceLine[] {
  return marks(prices, reference).map((m) => ({ price: m.price, label: `${m.label} ${formatPrice(m.price)}`, tone: m.tone }));
}

/**
 * The prices on the chart, highlighted and colour-matched to its lines: what the token trades at on Base,
 * and the real stock's close, pre-market or after-hours price, so the gap between them is easy to see.
 */
export default function MarketPriceLegend({ basePrice, prices, reference }: { basePrice: number | null | undefined; prices: SessionPrices | null; reference: Reference | undefined }) {
  const list = marks(prices, reference);
  const chip = "flex min-w-0 flex-col bg-[var(--surface)] px-3 py-2";
  return (
    <ul aria-label="Prices on the chart" className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none [&>li:last-child:nth-child(odd)]:col-span-2 sm:[&>li:last-child:nth-child(odd)]:col-span-1">
      <li className={chip}>
        <span className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--brand-text)]">
          <span aria-hidden className="h-2 w-2 rounded-full bg-[var(--brand)]" /> Price on Base
        </span>
        <span className="text-base font-black tabular-nums text-[var(--ink)]">{basePrice ? `$${formatPrice(basePrice)}` : "—"}</span>
        <span className="text-[10px] text-[var(--ink-muted)]">What you trade at, 24/7</span>
      </li>
      {list.map((m) => (
        <li key={m.key} className={chip}>
          <span className="flex items-center gap-1.5 text-[11px] font-bold" style={{ color: PRICE_LINE_COLOR[m.tone] }}>
            <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: PRICE_LINE_COLOR[m.tone] }} /> {m.label}
          </span>
          <span className="text-base font-black tabular-nums text-[var(--ink)]">${formatPrice(m.price)}</span>
          <span className="truncate text-[10px] text-[var(--ink-muted)]">{m.note}</span>
        </li>
      ))}
      {list.length === 0 && (
        <li className={`${chip} col-span-1 sm:col-span-3`}>
          <span className="text-[11px] font-bold text-[var(--ink-muted)]">Stock market prices</span>
          <span className="text-base font-black text-[var(--ink)]">—</span>
          <span className="text-[10px] text-[var(--ink-muted)]">Not available right now</span>
        </li>
      )}
    </ul>
  );
}
