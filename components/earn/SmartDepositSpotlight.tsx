"use client";

import { useEffect, useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import type { NormalizedMarket } from "@/lib/lending/discovery/types";
import { classifyStockMarket, isApyUnreliable, marketDepthUsd } from "@/lib/lending/stock-market-groups";
import type { SmartVaultTarget } from "@/components/lending/SmartVaultDrawer";
import { SmallPoolBadge, isSmallPoolUsd } from "@/components/lending/SmallPool";
import ProfileBox, { CELL, CELLS, PILL, PILL_MAIN } from "@/components/profile/ProfileBox";
import TokenLogo from "@/components/ui/TokenLogo";

const SHOWN = 6;
const depthUsd = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`);

/** The stock pools Smart deposit can fill: Beefy pair vaults taking deposits, the deepest one per stock. */
export function smartDepositPools(markets: NormalizedMarket[]): NormalizedMarket[] {
  const best = new Map<string, NormalizedMarket>();
  for (const m of markets) {
    if (m.protocol !== "beefy" || classifyStockMarket(m) !== "lp" || m.canSupply === false || !m.contractAddress) continue;
    const sym = (m.collateralAsset ?? m.supplyAsset).symbol;
    const prev = best.get(sym);
    if (!prev || marketDepthUsd(m) > marketDepthUsd(prev)) best.set(sym, m);
  }
  return [...best.values()].sort((a, b) => marketDepthUsd(b) - marketDepthUsd(a));
}

/**
 * Earn's headline: deposit into a stock pool paying with USDC, ETH or the stock itself. The app swaps what is
 * missing, adds the liquidity and stakes it in one step (the Smart deposit drawer shows and checks it first).
 */
export default function SmartDepositSpotlight({ markets, loading, onOpen }: { markets: NormalizedMarket[]; loading: boolean; onOpen: (t: SmartVaultTarget) => void }) {
  const pools = useMemo(() => smartDepositPools(markets), [markets]);
  const [all, setAll] = useState(false);
  // Links to #smart-deposit land before the pools load; scroll once they have.
  const ready = pools.length > 0;
  useEffect(() => {
    if (ready && window.location.hash === "#smart-deposit") document.getElementById("smart-deposit")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [ready]);
  if (!loading && pools.length === 0) return null;
  const shown = all ? pools : pools.slice(0, SHOWN);
  return (
    <div id="smart-deposit" className="scroll-mt-24">
      <ProfileBox
        title="Smart deposit: pay with USDC, ETH or the stock"
        note="Pick a pool. You don't need both tokens: we swap what's missing, add it to the pool and stake it, in one step. Withdraw back to one token any time."
        actions={pools.length > SHOWN && (
          <button type="button" onClick={() => setAll((v) => !v)} className={`${PILL} cursor-pointer`}>
            {all ? "Show fewer" : `All ${pools.length} pools`}
          </button>
        )}
      >
        <ul className={`${CELLS} grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`}>
          {loading && pools.length === 0
            ? [0, 1, 2].map((i) => <li key={i} aria-hidden className={`${CELL} h-28 animate-pulse`} />)
            : shown.map((m) => {
                const stock = m.collateralAsset ?? m.supplyAsset;
                const depth = marketDepthUsd(m);
                const rate = isApyUnreliable(m) || !Number.isFinite(m.supplyApy) || m.supplyApy <= 0 ? "Rate —" : `${m.supplyApy.toFixed(m.supplyApy >= 100 ? 0 : 2)}% a year`;
                return (
                  <li key={m.contractAddress} className={CELL}>
                    <span className="flex items-center gap-2 text-base font-black text-[var(--ink)]">
                      <TokenLogo address={stock.address} symbol={stock.symbol} size={28} alt="" />
                      {stock.symbol} pool
                      {isSmallPoolUsd(depth) && <SmallPoolBadge />}
                    </span>
                    <span className="text-sm font-bold tabular-nums text-[var(--ink)]">{rate}</span>
                    <span className="text-xs text-[var(--ink-muted)]">Beefy on Aerodrome · deposited {depth > 0 ? depthUsd(depth) : "—"}</span>
                    <button
                      type="button"
                      onClick={() => onOpen({ mode: "lp", vault: m.contractAddress as `0x${string}`, stockSymbol: stock.symbol, apy: m.supplyApy, venue: "Beefy on Aerodrome", sourceLink: m.sourceLink })}
                      className={`${PILL_MAIN} mt-2 cursor-pointer self-start`}
                    >
                      <Sparkles size={14} aria-hidden /> Deposit with USDC, ETH or {stock.symbol}
                    </button>
                  </li>
                );
              })}
        </ul>
        <p className="pt-3 text-[11px] text-[var(--ink-muted)]">Pool rates come from fees and rewards, change daily, and are never promised. Prices of both tokens move. Not investment advice.</p>
      </ProfileBox>
    </div>
  );
}
