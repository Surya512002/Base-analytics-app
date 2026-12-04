"use client";

import { useEffect, useState } from "react";

const TTL_MS = 5 * 60_000;
/** Requests in flight at once, so a long list does not flood the quote pools. */
const WORKERS = 3;
const seen = new Map<string, { at: number; lossPct: number }>();

/** Sell-back loss per stock address (lower case), filled in as readings arrive. Unread stocks are absent. */
export function useSellBack(addresses: string[]): Record<string, number> {
  const [losses, setLosses] = useState<Record<string, number>>({});
  const key = addresses.map((a) => a.toLowerCase()).join(","); // list order, so the top rows are read first

  useEffect(() => {
    let alive = true;
    const known: Record<string, number> = {};
    const queue: string[] = [];
    for (const a of key ? key.split(",") : []) {
      const hit = seen.get(a);
      if (hit && Date.now() - hit.at < TTL_MS) known[a] = hit.lossPct;
      else queue.push(a);
    }
    setLosses(known);
    const work = async () => {
      for (let a = queue.shift(); a && alive; a = queue.shift()) {
        try {
          // A request that never answers must not hold up the rows behind it.
          const res = await fetch(`/api/stocks/sell-back?token=${a}`, { signal: AbortSignal.timeout(30_000) });
          const { lossPct } = (await res.json()) as { lossPct?: number | null };
          if (!res.ok || typeof lossPct !== "number") continue;
          seen.set(a, { at: Date.now(), lossPct });
          if (alive) setLosses((prev) => ({ ...prev, [a]: lossPct }));
        } catch {
          // The row keeps its dash.
        }
      }
    };
    for (let i = 0; i < WORKERS; i++) void work();
    return () => {
      alive = false;
    };
  }, [key]);

  return losses;
}
