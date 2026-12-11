"use client";

import { useEffect, useState } from "react";
import { createBasePublicClient } from "@/lib/utils/base-rpc";

/** Base gas usually sits far below 1 gwei, so show enough digits to be honest about it. */
export function gweiText(wei: bigint): string {
  const gwei = Number(wei) / 1e9;
  if (gwei >= 1) return gwei.toFixed(1);
  if (gwei >= 0.01) return gwei.toFixed(3);
  return gwei.toPrecision(2);
}

/** "Base Mainnet · 8453 · 0.006 Gwei": the live gas price, read every 30 seconds, or a dash. */
export default function NetworkPill() {
  const [gas, setGas] = useState<string | null>(null);
  useEffect(() => {
    const client = createBasePublicClient();
    let live = true;
    const read = () =>
      client
        .getGasPrice()
        .then((wei) => live && setGas(gweiText(wei)))
        .catch(() => live && setGas(null));
    void read();
    const id = window.setInterval(read, 30_000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, []);

  return (
    <span className="network-pill hidden items-center gap-2 2xl:inline-flex" title="Network and live gas price">
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--sage)]" />
      Base Mainnet · 8453 · <span className="tabular-nums">{gas ? `${gas} Gwei` : "—"}</span>
    </span>
  );
}
