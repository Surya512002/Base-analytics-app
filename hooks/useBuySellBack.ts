"use client";

import { useEffect, useRef, useState } from "react";
import { formatUnits } from "viem";
import { fetchSwapQuote } from "@/lib/api/launchpad-client";
import { USDC_DECIMALS } from "@/lib/launchpad/tokens-base";

/**
 * For a stock buy on screen: what the same tokens would fetch if sold straight back, in USDC.
 * `buyKey` names the buy being typed and `quotedKey` the buy the shown quote belongs to, so an
 * older quote is never measured against a newer amount.
 */
export function useBuySellBack(a: { buyKey: string | null; quotedKey: string | null; token: string; decimals: number; units: number }) {
  const [result, setResult] = useState<{ key: string; backUsd: number | null } | null>(null);
  const asked = useRef("");
  const { buyKey, quotedKey, token, decimals, units } = a;

  useEffect(() => {
    if (!buyKey || quotedKey !== buyKey || !(units > 0) || asked.current === buyKey) return;
    asked.current = buyKey;
    void fetchSwapQuote({
      token,
      direction: "sell",
      amount: units.toFixed(Math.min(decimals, 8)),
      decimals,
      slippageBps: 100,
      receiveAsset: "usdc",
      counterDecimals: USDC_DECIMALS,
    })
      .then((q) => (q.hasLiquidity ? Number(formatUnits(BigInt(q.amountOut), USDC_DECIMALS)) : null))
      .catch(() => null)
      .then((backUsd) => {
        if (asked.current === buyKey) setResult({ key: buyKey, backUsd });
      });
  }, [buyKey, quotedKey, token, decimals, units]);

  const done = Boolean(buyKey && result?.key === buyKey);
  return { checking: Boolean(buyKey) && !done, backUsd: done ? result!.backUsd : null };
}
