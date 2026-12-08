"use client";

import { useState } from "react";
import { Share2 } from "lucide-react";
import type { CostBasisState } from "@/hooks/useCostBasis";
import { holdingResult } from "@/lib/stocks/cost-basis";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";
import { twitterShare, warpcast } from "@/lib/utils/share";

/** The link a profit card opens: the card's page, with this wallet as the visitor's inviter. */
export const gainLink = (origin: string, wallet: string, symbol: string) =>
  `${origin.replace(/\/$/, "")}/gain?ref=${wallet.toLowerCase()}&s=${encodeURIComponent(symbol)}`;

/**
 * "Share" under a holding whose purchase price is fully known. The card itself is drawn by the server from
 * the wallet's own buys (lib/og/profit-card-data.ts), so it shows the same real figure to whoever opens it.
 */
export default function ShareGain({ wallet, cost, token, held, priceUsd }: { wallet: string; cost: CostBasisState | null; token: string; held: number; priceUsd: number | null }) {
  const [copied, setCopied] = useState(false);
  const stock = getTokenizedStockByAddress(token);
  const r = cost?.status === "ready" ? holdingResult(cost.positions[token.toLowerCase()], held, priceUsd) : null;
  if (!stock || !r || r.partial || typeof window === "undefined") return null;

  const link = gainLink(window.location.origin, wallet, stock.symbol);
  const text = `I'm ${r.gainPct >= 0 ? "up" : "down"} ${Math.abs(r.gainPct).toFixed(1)}% on ${stock.underlyingTicker}, a tokenized stock on Base. Trade it with my link:`;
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
        <Share2 size={12} aria-hidden /> Share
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
