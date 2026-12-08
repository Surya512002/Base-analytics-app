"use client";

import { useState } from "react";
import { Share2 } from "lucide-react";
import type { CostBasisState } from "@/hooks/useCostBasis";
import { holdingResult } from "@/lib/stocks/cost-basis";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";
import { twitterShare, warpcast } from "@/lib/utils/share";

/** The link a profit card opens: the card's page, with this wallet as the visitor's inviter. */
export const gainLink = (origin: string, wallet: string, symbol: string, tx?: string) =>
  `${origin.replace(/\/$/, "")}/gain?ref=${wallet.toLowerCase()}&s=${encodeURIComponent(symbol)}${tx ? `&tx=${tx.toLowerCase()}` : ""}`;

const pct = (n: number) => `${Math.abs(n).toFixed(1)}%`;

/** X, Farcaster and copy for one card link. The server draws the card, so it shows the same real figure to whoever opens it. */
export function ShareMenu({ link, text, label = "Share" }: { link: string; text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const item = "flex min-h-11 w-full cursor-pointer items-center rounded-lg px-3 text-left text-xs font-bold text-[var(--ink)] hover:bg-[var(--surface-2)]";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <details className="relative mt-1">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-[11px] font-bold text-[var(--brand-text)]">
        <Share2 size={12} aria-hidden /> {label}
      </summary>
      <div className="absolute left-0 z-20 mt-1 w-52 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-1 shadow-lg">
        <a href={twitterShare(text, link)} target="_blank" rel="noopener noreferrer" className={item}>
          Share on X
        </a>
        <a href={warpcast(text, link)} target="_blank" rel="noopener noreferrer" className={item}>
          Share on Farcaster
        </a>
        <button type="button" onClick={() => void copy()} className={item}>
          {copied ? "Link copied" : "Copy link"}
        </button>
        <p className="px-3 pb-2 pt-1 text-[10px] text-[var(--ink-muted)]">Shows your percentage only, never amounts. Friends who trade through it earn you invite fees.</p>
      </div>
    </details>
  );
}

/** "Share" under a holding whose purchase price is fully known. */
export default function ShareGain({ wallet, cost, token, held, priceUsd }: { wallet: string; cost: CostBasisState | null; token: string; held: number; priceUsd: number | null }) {
  const stock = getTokenizedStockByAddress(token);
  const r = cost?.status === "ready" ? holdingResult(cost.positions[token.toLowerCase()], held, priceUsd) : null;
  if (!stock || !r || r.partial || typeof window === "undefined") return null;
  const text = `I'm ${r.gainPct >= 0 ? "up" : "down"} ${pct(r.gainPct)} on ${stock.underlyingTicker}, a tokenized stock on Base. Trade it with my link:`;
  return <ShareMenu link={gainLink(window.location.origin, wallet, stock.symbol)} text={text} />;
}

/** "Share" beside one sale whose profit or loss is known. */
export function ShareSale({ wallet, token, hash, usd, gainUsd }: { wallet: string; token: string; hash: string; usd: number | null; gainUsd: number | null }) {
  const stock = getTokenizedStockByAddress(token);
  if (!stock || usd == null || gainUsd == null || !(usd - gainUsd > 0) || typeof window === "undefined") return null;
  const g = (gainUsd / (usd - gainUsd)) * 100;
  const text = `I sold ${stock.underlyingTicker} at ${g >= 0 ? "+" : "−"}${pct(g)}, a tokenized stock on Base. Trade it with my link:`;
  return <ShareMenu link={gainLink(window.location.origin, wallet, stock.symbol, hash)} text={text} />;
}

/** "Share my portfolio" when the purchase price of every stock held is fully known. */
export function SharePortfolio({ wallet, cost, holdings }: { wallet: string; cost: CostBasisState | null; holdings: Array<{ address: string; balance: number; price: number | null }> }) {
  if (cost?.status !== "ready" || typeof window === "undefined") return null;
  let paid = 0;
  let gain = 0;
  let count = 0;
  for (const h of holdings) {
    if (!(h.balance > 0)) continue;
    const r = holdingResult(cost.positions[h.address.toLowerCase()], h.balance, h.price);
    if (!r || r.partial) return null;
    paid += r.qty * r.avgPaidUsd;
    gain += r.gainUsd;
    count += 1;
  }
  if (count === 0 || !(paid > 0)) return null;
  const g = (gain / paid) * 100;
  const text = `My tokenized stock portfolio on Base is ${g >= 0 ? "up" : "down"} ${pct(g)} across ${count} stock${count === 1 ? "" : "s"}. Trade stocks with my link:`;
  return <ShareMenu link={gainLink(window.location.origin, wallet, "all")} text={text} label="Share my portfolio" />;
}
