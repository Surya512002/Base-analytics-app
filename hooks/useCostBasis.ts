"use client";

import { useEffect, useState } from "react";
import type { CostPosition } from "@/lib/stocks/cost-basis";

export type CostBasisState =
  | { status: "loading" | "failed" | "too-long" }
  | { status: "ready"; positions: Record<string, CostPosition> };

/**
 * The wallet's purchase prices, keyed by stock address in lower case. Null when there is no wallet.
 * `version` changes after a trade, to read the history again.
 */
export function useCostBasis(wallet: string | null | undefined, version: string | number = 0): CostBasisState | null {
  const [state, setState] = useState<{ wallet: string; value: CostBasisState } | null>(null);

  useEffect(() => {
    if (!wallet) return;
    let alive = true;
    const done = (value: CostBasisState) => alive && setState({ wallet, value });
    fetch(`/api/stocks/cost-basis?address=${wallet}${version ? "&fresh=1" : ""}`, { signal: AbortSignal.timeout(60_000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { complete: boolean; positions: Record<string, CostPosition> }) => done(j.complete ? { status: "ready", positions: j.positions } : { status: "too-long" }))
      .catch(() => done({ status: "failed" }));
    return () => {
      alive = false;
    };
  }, [wallet, version]);

  if (!wallet) return null;
  // Never show one wallet's figures under another.
  return state?.wallet === wallet ? state.value : { status: "loading" };
}
