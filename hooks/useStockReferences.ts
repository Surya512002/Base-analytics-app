"use client";

import { useEffect, useState } from "react";
import { readChainlinkReference, readChainlinkReferences } from "@/lib/stocks/chainlink-reference";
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

/** One stock's Chainlink price, refreshed each minute; undefined until read or when it has none. */
export function useStockReference(address: string | null | undefined): Reference | undefined {
  const [read, setRead] = useState<{ address: string; ref: Reference | undefined }>();
  useEffect(() => {
    if (!address) return;
    let alive = true;
    const load = () => void readChainlinkReference(address).then((r) => alive && setRead({ address, ref: r ?? undefined }));
    load();
    const id = setInterval(load, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [address]);
  return read && read.address === address ? read.ref : undefined;
}
