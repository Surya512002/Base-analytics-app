"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import StockHeatmap from "@/components/markets/terminal/StockHeatmap";
import DexSwapCard from "@/components/swap/DexSwapCard";
import type { SwapCounter } from "@/components/launchpad/TokenPickerDialog";
import { useAaveV4 } from "@/components/lending/useAaveV4";
import type { WalletAppState } from "@/hooks/useWalletApp";
import { useMarketBoard } from "@/hooks/useMarketBoard";
import { mostTradedItems, type MarketItem } from "@/lib/markets/board";
import type { AaveV4Overview, AaveV4Position } from "@/lib/lending/aave-v4/read";
import { resolveSwapToken } from "@/lib/swap/token-metadata";
import { buyPayWith } from "@/lib/swap/quick-trade";
import { BORROW_HREF, SELL_MANY_HREF, STOCK_LIST_HREF } from "@/lib/constants/destinations";
import { PLACE_HREF } from "@/lib/nav/directory";

const money = (n: number, digits = 0) => `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
/** $148.2M style for big totals. */
export function compactMoney(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return money(n);
}

/**
 * Price of one collateral stock at which the account's health would reach 1.0, other prices unchanged.
 * health = Σ(weight × value) / debt, so this stock's weighted value may fall by (health − 1) × debt.
 * null when there is no debt or the stock alone can't take the account to the line.
 */
export function liquidationPrice(o: { price: number; usd: number; factorPct: number; health: number | null; debt: number }): number | null {
  if (!o.health || o.debt <= 0 || o.usd <= 0 || o.factorPct <= 0) return null;
  const weighted = (o.factorPct / 100) * o.usd;
  const room = (o.health - 1) * o.debt;
  const p = o.price * (1 - room / weighted);
  return p > 0 && Number.isFinite(p) ? p : null;
}

export function healthLabel(h: number | null): { text: string; tone: "safe" | "watch" | "risk" } | null {
  if (h == null) return null;
  if (h >= 1.5) return { text: `${h.toFixed(2)} Safe`, tone: "safe" };
  if (h >= 1.15) return { text: `${h.toFixed(2)} Watch`, tone: "watch" };
  return { text: `${h.toFixed(2)} At risk`, tone: "risk" };
}

function Ledger({ rows }: { rows: Array<[string, string, string?]> }) {
  return (
    <dl className="ledger-rows">
      {rows.map(([k, v, tone]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd className={`tabular-nums ${tone ?? ""}`}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Hero({ items, aave }: { items: MarketItem[]; aave: AaveV4Overview | null }) {
  const stocks = items.filter((x) => x.kind === "stock");
  const priced = stocks.filter((x) => x.change24h != null);
  const up = priced.filter((x) => (x.change24h ?? 0) > 0).length;
  const volume = stocks.reduce((n, x) => n + (x.volume24h ?? 0), 0);
  const collateral = aave ? aave.stocks.reduce((n, s) => n + s.suppliedUsd, 0) : null;
  return (
    <div className="ledger-pad">
      <p className="ledger-kicker">Programmable stock markets</p>
      <h1 id="home-title" className="ledger-display">Tokenized US Equities on Base.</h1>
      <p className="ledger-lede">
        Own fractional US stocks in your own wallet. Borrow USDC against them on Aave and Morpho, and run indexes that rebalance on their own.
      </p>
      <ul className="ledger-tags" aria-label="What you can do">
        <li>Fractional</li>
        <li>Self-custody</li>
        <li>Aave · Morpho</li>
        <li>Auto-indexes</li>
      </ul>
      <p className="ledger-kicker">Market ledger · live on Base</p>
      <Ledger
        rows={[
          ["Stocks on Base", stocks.length ? String(stocks.length) : "—"],
          ["Up today", priced.length ? `${up} of ${priced.length}` : "—", "sage"],
          ["24h stock volume", volume > 0 ? compactMoney(volume) : "—"],
          ["Stocks backing Aave loans", collateral != null ? compactMoney(collateral) : "—"],
          ["USDC lent on Aave", aave ? compactMoney(aave.usdc.totalBorrowedUsd) : "—"],
        ]}
      />
    </div>
  );
}

function CreditLedger({ aave, position, loading }: { aave: AaveV4Overview | null; position: AaveV4Position | null; loading: boolean }) {
  const health = position?.healthFactor ?? null;
  const debt = position?.debtUsdc ?? 0;
  return (
    <section aria-labelledby="credit-title" className="ledger-section">
      <div className="ledger-section-head">
        <h2 id="credit-title" className="ledger-h2">Credit ledger · Aave &amp; Morpho</h2>
        <Link href={BORROW_HREF} className="ledger-kicker hover:underline">Borrow USDC</Link>
      </div>
      {!aave ? (
        <p role="status" className="ledger-pad text-[13px] text-[var(--ink-muted)]">{loading ? "Loading lending markets…" : "Lending markets are not available right now."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="ledger-table">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Max LTV</th>
                <th>Borrow APR</th>
                <th>Liquidation price</th>
                <th>Health</th>
              </tr>
            </thead>
            <tbody>
              {aave.stocks.filter((s) => !s.paused).slice(0, 7).map((s) => {
                const held = position?.collateral.find((c) => c.symbol === s.symbol && c.collateralOn && c.usd > 0);
                const liq = held ? liquidationPrice({ price: s.priceUsd, usd: held.usd, factorPct: held.collateralFactor, health, debt }) : null;
                const h = held ? healthLabel(health) : null;
                return (
                  <tr key={s.symbol}>
                    <td>
                      <b>{s.symbol}</b> <span className="text-[var(--ink-muted)]">· Aave</span>
                    </td>
                    <td className="tabular-nums">{s.collateralFactor.toFixed(0)}%</td>
                    <td className="tabular-nums">{aave.usdc.borrowApr.toFixed(2)}%</td>
                    <td className="tabular-nums">{liq ? money(liq, 2) : "—"}</td>
                    <td>{h ? <span className={`ledger-badge ledger-badge-${h.tone} tabular-nums`}>{h.text}</span> : <span className="text-[var(--ink-muted)]">—</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="ledger-note">Health and liquidation price show for stocks you have borrowed against. Morpho markets are in Borrow &amp; Earn.</p>
        </div>
      )}
    </section>
  );
}

type Mode = "buy" | "sell" | "borrow";

function Ticket({ app, guest, onRequestConnect, stock, position }: { app: WalletAppState; guest: boolean; onRequestConnect?: () => void; stock: MarketItem | null; position: AaveV4Position | null }) {
  const [mode, setMode] = useState<Mode>("buy");
  const address = stock?.address ?? null;
  const [token, setToken] = useState<{ address: string; counter: SwapCounter | null } | null>(null);
  useEffect(() => {
    if (!address) return;
    let alive = true;
    void resolveSwapToken(address).then((r) => alive && setToken({ address, counter: r.counter }));
    return () => {
      alive = false;
    };
  }, [address]);
  const ready = token && token.address === address ? token.counter : null;
  const health = healthLabel(position?.healthFactor ?? null);

  return (
    <div className="ledger-pad ledger-ticket">
      <p className="ledger-kicker">Trade &amp; collateral ticket</p>
      <div role="tablist" aria-label="Ticket" className="ledger-modes">
        {([["buy", "Buy Stock"], ["sell", "Sell Many"], ["borrow", "Borrow USDC"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)} className={mode === id ? "on" : ""}>
            {label}
          </button>
        ))}
      </div>

      {mode === "buy" &&
        (ready ? (
          <DexSwapCard key={address ?? "stock"} app={app} guestMode={guest} compact onRequestConnect={onRequestConnect} prefillFromCounter={buyPayWith(ready)} currentBuyToken={ready} />
        ) : (
          <p role="status" className="ledger-empty">Loading the order form…</p>
        ))}
      {mode === "sell" && (
        <div className="ledger-empty">
          <p>Pick any of your stocks and tokens and sell them for USDC or ETH in one go.</p>
          <Link href={SELL_MANY_HREF} className="ledger-cta">Open Sell Many</Link>
        </div>
      )}
      {mode === "borrow" && (
        <div className="ledger-empty">
          <p>Borrow USDC against your stocks on Aave. Your stocks stay yours; repay any time.</p>
          <Link href={BORROW_HREF} className="ledger-cta">Borrow USDC</Link>
        </div>
      )}

      <div className="ledger-impact">
        <p className="ledger-kicker">Account health</p>
        {health ? (
          <div className="flex items-baseline justify-between gap-3 pt-2">
            <span className="ledger-h2 tabular-nums">{position!.healthFactor!.toFixed(2)}</span>
            <span className={`ledger-badge ledger-badge-${health.tone}`}>{health.tone === "safe" ? "Safe" : health.tone === "watch" ? "Watch" : "At risk"}</span>
          </div>
        ) : (
          <p className="pt-2 text-[13px] text-[var(--ink-muted)]">No loan open. Borrowing shows its health here; 1.00 is the liquidation line.</p>
        )}
        {position && position.borrowableUsd > 0 && (
          <p className="pt-2 text-[12px] text-[var(--ink-muted)]">
            You can still borrow <span className="tabular-nums">{money(position.borrowableUsd, 2)}</span>
          </p>
        )}
      </div>
    </div>
  );
}

/** Home as a three-column ledger: what the app is and live figures, the stock map and loans, then a trade ticket. */
export default function HomeTerminal({ app, guest = false, onRequestConnect }: { app: WalletAppState; guest?: boolean; onRequestConnect?: () => void }) {
  const board = useMarketBoard();
  const user = guest ? null : app.wallet?.address ?? null;
  const { overview, position, loading } = useAaveV4(true, user);
  const top = mostTradedItems(board.items.filter((x) => x.kind === "stock"), 1)[0] ?? null;

  return (
    <section aria-labelledby="home-title" className="ledger-grid">
      <div className="ledger-col">
        <Hero items={board.items} aave={overview} />
      </div>
      <div className="ledger-col min-w-0">
        <StockHeatmap items={board.items} loading={board.loading} />
        <CreditLedger aave={overview} position={position} loading={loading} />
        <p className="ledger-note">
          <Link href={STOCK_LIST_HREF} className="hover:underline">See every stock</Link> · <Link href={PLACE_HREF.earn} className="hover:underline">Pools that pay a yearly rate</Link>
        </p>
      </div>
      <div className="ledger-col ledger-col-ticket">
        <Ticket app={app} guest={guest} onRequestConnect={onRequestConnect} stock={top} position={position} />
      </div>
    </section>
  );
}

