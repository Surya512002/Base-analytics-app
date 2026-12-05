"use client";

import { useEffect, useState } from "react";
import { readChainlinkReferences } from "@/lib/stocks/chainlink-reference";
import type { Reference } from "@/lib/markets/reference-gap";

/** Every listed stock's Chainlink price, keyed by token address in lower case; empty until read. */
export function useStockReferences(): Record<string, Reference> {
  const [refs, setRefs] = useState<Record<string, Reference>>({});
  useEffect(() => {
    let alive = true;
    const load = () => void readChainlinkReferences().then((r) => alive && setRefs(r)).catch(() => {});
    load();
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  return refs;
}
