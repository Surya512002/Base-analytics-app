"use client";

import { useEffect, useState } from "react";
import { COINBASE_LIQUID_STOCKS } from "@/lib/stocks/live-stocks.generated";

let saved: Record<string, number> | null = null;

/** Until live figures arrive, the stored list (deepest first) gives the order; it carries no amounts. */
const storedRank = new Map(COINBASE_LIQUID_STOCKS.map((a, i) => [a.toLowerCase(), COINBASE_LIQUID_STOCKS.length - i]));

/**
 * Live pooled USD per stock, fetched when first needed. `live` is null until it arrives (or if it
 * can't be read); `weight` always works for sorting.
 */
export function useStockLiquidity(wanted: boolean) {
  const [live, setLive] = useState(saved);
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    fetch("/api/stocks/liquidity")
      .then((r) => (r.ok ? (r.json() as Promise<{ liquidity?: Record<string, number> }>) : null))
      .then((d) => {
        if (!d?.liquidity) return;
        saved = d.liquidity;
        if (alive) setLive(saved);
      })
      .catch(() => {
        /* the stored order and labels still apply */
      });
    return () => {
      alive = false;
    };
  }, [wanted]);
  return { live, weight: (address: string) => (live ? (live[address] ?? 0) : (storedRank.get(address) ?? 0)) };
}
