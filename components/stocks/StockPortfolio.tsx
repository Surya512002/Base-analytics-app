"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Loader2, PieChart, Plus, RefreshCw, Scale, Trash2, TrendingUp, Wallet } from "lucide-react";
import { useWalletHoldings } from "@/hooks/useWalletHoldings";
import TokenLogo from "@/components/ui/TokenLogo";
import ShareCount from "@/components/stocks/ShareCount";
import { HoldingCost } from "@/components/stocks/CostNotes";
import ShareGain, { SharePortfolio } from "@/components/stocks/ShareGain";
import FirstBuy from "@/components/stocks/FirstBuy";
import SellHoldings, { type BasketSellRunner, type SellableToken } from "@/components/stocks/SellHoldings";
import { useCostBasis } from "@/hooks/useCostBasis";
import WaitingRewards from "@/components/stocks/WaitingRewards";
import TradeHistory from "@/components/stocks/TradeHistory";
import IdleUsdc from "@/components/stocks/IdleUsdc";
import WhatStocksEarn from "@/components/stocks/WhatStocksEarn";
import type { NormalizedMarket } from "@/lib/lending/discovery/types";
import IndexBorrowCard from "@/components/stocks/IndexBorrowCard";
import { useIndexBorrow } from "@/hooks/useIndexBorrow";
import { formatUnits } from "viem";
import type { ConnectionType } from "@/lib/types/wallet";
import { BASE_OFFICIAL_STOCKS } from "@/lib/stocks/base-verified";
import { buildSwapLink } from "@/lib/swap/swap-link";
import { USDC_BASE } from "@/lib/utils/voucher";
import { BASKETS } from "./basket-math";
import { INDEX_HREF } from "@/lib/constants/destinations";
import { limitBreaches, parseRules, rulesKey, targetsKey, type IndexRules } from "@/lib/stocks/index-builder";
import {
  MAX_TARGET_STOCKS,
  allocation,
  drift,
  equalTargets,
  planRebalance,
  mixReturnPct,
  validateTargets,
  type Targets,
  withLocked,
} from "@/lib/stocks/portfolio-math";
import type { AssetMarketRow } from "@/lib/lending/asset-row";
import { signedPct, useStockReturns } from "@/hooks/useStockReturns";
import { MAX_UNATTENDED_SHORTFALL_PCT, fairFloor } from "@/lib/swap/price-guard";

type SwapRunner = (args: {
  token: string;
  symbol: string;
  decimals: number;
  direction: "buy" | "sell";
  amount: string;
  slippageBps: number;
  payAsset?: "eth" | "usdc" | "token";
  receiveAsset?: "eth" | "usdc" | "token";
  counterDecimals?: number;
  floorOut?: bigint;
  floorMessage?: string;
}) => Promise<boolean>;

type RunStep = { kind: "sell" | "buy"; symbol: string; usd: number; token: `0x${string}`; decimals: number; amount: string; priceUsd: number | null };

const SLIPPAGE_BPS = 100;
/** With no extra cash the buys are paid by the sells, so keep 1% back for fees and price movement. */
const BUY_HEADROOM = 0.99;

const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n: number) => `${n.toFixed(1)}%`;

function readRules(wallet: string): IndexRules | null {
  try {
    return parseRules(localStorage.getItem(rulesKey(wallet)));
  } catch {
    return null;
  }
}

function readTargets(wallet: string): Targets | null {
  try {
    const raw = JSON.parse(localStorage.getItem(targetsKey(wallet)) ?? "null") as Targets | null;
    if (!raw || typeof raw !== "object") return null;
    const clean: Targets = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === "number" && BASE_OFFICIAL_STOCKS.some((s) => s.symbol === k)) clean[k] = v;
    return validateTargets(clean) === null ? clean : null;
  } catch {
    return null;
  }
}

/**
 * Your tokenized stocks as one portfolio: what you hold, the mix you want, how far you have drifted,
 * the trades that fix it, and where each stock can earn. Nothing here moves money by itself: every
 * trade opens the normal Swap with the amount filled in, so the usual quote, price-impact, region
 * and wallet checks all still apply.
 */
export default function StockPortfolio({
  walletAddress,
  onRequestConnect,
  rows,
  onOpenStock,
  onSwap,
  onBasketSell,
  connType = null,
  markets = [],
}: {
  /** Live Earn markets; empty until they are read. */
  markets?: NormalizedMarket[];
  walletAddress: string | null;
  /** How the wallet is connected, for borrowing. */
  connType?: ConnectionType | null;
  onRequestConnect?: () => void;
  rows: AssetMarketRow[];
  onOpenStock: (symbol: string) => void;
  /** The app's own swap (same quote, price-impact, region and wallet checks as the Swap page). */
  onSwap?: SwapRunner;
  /** Sells several stocks for USDC in one go. */
  onBasketSell?: BasketSellRunner;
}) {
  const holdings = useWalletHoldings(walletAddress);
  const official = useMemo(() => new Map(BASE_OFFICIAL_STOCKS.map((s) => [s.symbol, s])), []);
  const byAddress = useMemo(() => new Map(BASE_OFFICIAL_STOCKS.map((s) => [s.address.toLowerCase(), s.symbol])), []);
  const rowBySymbol = useMemo(() => new Map(rows.map((r) => [r.symbol, r])), [rows]);

  const borrow = useIndexBorrow(walletAddress);
  const [costVersion, setCostVersion] = useState(0);
  const cost = useCostBasis(walletAddress, costVersion);
  const refreshAll = () => {
    setCostVersion((v) => v + 1);
    void holdings.refresh?.();
    void borrow.refresh();
  };

  // Wallet stocks keyed by their official symbol (matched by address, so a look-alike symbol never counts).
  const walletStocks = useMemo(() => {
    const out: Array<{ symbol: string; address: `0x${string}`; balance: number; valueUsd: number; price: number | null; decimals: number }> = [];
    for (const t of holdings.allTokens) {
      if (!t.address || t.isSpam || t.balanceNumber <= 0) continue;
      const symbol = byAddress.get(t.address.toLowerCase());
      if (!symbol) continue;
      out.push({ symbol, address: t.address, balance: t.balanceNumber, valueUsd: t.usdValue, price: t.priceUsd, decimals: t.decimals });
    }
    return out;
  }, [holdings.allTokens, byAddress]);

  // What can be sold in one go: the exact wallet balance of each stock (loan security stays put).
  const sellable: SellableToken[] = useMemo(() => {
    const out: SellableToken[] = [];
    for (const t of holdings.allTokens) {
      const symbol = t.address ? byAddress.get(t.address.toLowerCase()) : undefined;
      if (!symbol || t.isSpam || !t.balanceRaw || BigInt(t.balanceRaw) <= BigInt(0)) continue;
      out.push({ symbol, address: t.address as `0x${string}`, decimals: t.decimals, balanceRaw: BigInt(t.balanceRaw), valueUsd: t.usdValue, logo: t.logo });
    }
    return out.sort((a, b) => b.valueUsd - a.valueUsd);
  }, [holdings.allTokens, byAddress]);

  // Stocks locked as loan security still count as held; only the wallet part can be sold.
  const held = useMemo(
    () =>
      withLocked(
        walletStocks,
        (borrow.account?.stocks ?? []).map((s) => ({ symbol: s.symbol, address: s.address, decimals: s.decimals, priceUsd: s.priceUsd, walletTokens: Number(formatUnits(s.walletRaw, s.decimals)), lockedTokens: Number(formatUnits(s.lockedRaw, s.decimals)) }))
      ),
    [walletStocks, borrow.account]
  );
  // Wallet part only, leaving out dust under a dollar; a stock with no price stays in, with a dash.
  const earnable = held.filter((h) => h.balance > 0 && (!h.price || h.walletUsd >= 1));
  const lockedUsd = held.reduce((s, h) => s + h.lockedTokens * (h.price ?? 0), 0);
  const sellableUsd = useMemo(() => Object.fromEntries(held.map((h) => [h.symbol, h.walletUsd])), [held]);

  const totalUsd = held.reduce((s, h) => s + (h.valueUsd > 0 ? h.valueUsd : 0), 0);
  const alloc = useMemo(() => allocation(held.map((h) => ({ symbol: h.symbol, valueUsd: h.valueUsd }))), [held]);

  const [targets, setTargets] = useState<Targets | null>(null);
  /** Limits saved with an index from the builder; null for a hand-made mix. */
  const [rules, setRules] = useState<IndexRules | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [cash, setCash] = useState("");
  const returns = useStockReturns(held.map((h) => h.symbol).concat(Object.keys(targets ?? {})));
  const mix30 = targets ? mixReturnPct(targets, Object.fromEntries(Object.entries(returns).map(([k, v]) => [k, v?.[30]]))) : null;

  useEffect(() => {
    if (!walletAddress) return;
    setTargets(readTargets(walletAddress));
    setRules(readRules(walletAddress));
  }, [walletAddress]);

  const draftTargets: Targets = useMemo(() => {
    const out: Targets = {};
    for (const [k, v] of Object.entries(draft)) out[k] = Number(v);
    return out;
  }, [draft]);
  const draftError = editing ? validateTargets(draftTargets) : null;

  const startEdit = (base?: Targets | null) => {
    const seed = base ?? targets ?? (alloc.length >= 2 ? equalTargets(alloc.slice(0, MAX_TARGET_STOCKS).map((r) => r.symbol)) : {});
    setDraft(Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, String(v)])));
    setEditing(true);
  };
  const save = () => {
    if (!walletAddress || validateTargets(draftTargets) !== null) return;
    try {
      localStorage.setItem(targetsKey(walletAddress), JSON.stringify(draftTargets));
    } catch {
      /* private mode: still works for this visit */
    }
    setTargets(draftTargets);
    setEditing(false);
  };
  const clear = () => {
    if (walletAddress) {
      try {
        localStorage.removeItem(targetsKey(walletAddress));
        localStorage.removeItem(rulesKey(walletAddress));
      } catch {
        /* ignore */
      }
    }
    setTargets(null);
    setRules(null);
    setEditing(false);
  };

  const extraCash = Math.max(0, Number(cash) || 0);
  const holdingsForMath = useMemo(() => held.map((h) => ({ symbol: h.symbol, valueUsd: h.valueUsd })), [held]);
  // An index keeps its cash share out of any USDC added to it.
  const investCash = rules ? (extraCash * (100 - rules.cashPct)) / 100 : extraCash;
  const breaches = useMemo(() => (rules && targets ? limitBreaches(holdingsForMath, targets, rules) : []), [rules, targets, holdingsForMath]);
  const driftView = useMemo(() => (targets ? drift(holdingsForMath, targets, investCash) : null), [targets, holdingsForMath, investCash]);
  const plan = useMemo(
    () => (targets ? planRebalance(holdingsForMath, targets, { extraCashUsd: investCash, force: breaches.map((b) => b.symbol), sellableUsd }) : null),
    [targets, holdingsForMath, investCash, breaches, sellableUsd]
  );

  const [confirming, setConfirming] = useState(false);
  const [run, setRun] = useState<{ index: number; total: number; label: string } | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const steps: RunStep[] = useMemo(() => {
    if (!plan || plan.balanced) return [];
    const out: RunStep[] = [];
    for (const l of plan.sells) {
      const h = held.find((x) => x.symbol === l.symbol);
      if (!h || !h.price || h.price <= 0) continue;
      const qty = Math.min(h.balance, l.usd / h.price);
      if (!(qty > 0)) continue;
      out.push({ kind: "sell", symbol: l.symbol, usd: l.usd, token: h.address, decimals: h.decimals, amount: qty.toFixed(Math.min(h.decimals, 8)), priceUsd: h.price });
    }
    const headroom = extraCash > 0 ? 1 : BUY_HEADROOM;
    for (const l of plan.buys) {
      const st = official.get(l.symbol);
      if (!st) continue;
      const amt = Math.floor(l.usd * headroom * 100) / 100;
      if (amt < 1) continue;
      const h = held.find((x) => x.symbol === l.symbol);
      out.push({ kind: "buy", symbol: l.symbol, usd: amt, token: st.address, decimals: h?.decimals ?? 8, amount: amt.toFixed(2), priceUsd: rowBySymbol.get(l.symbol)?.priceUsd ?? h?.price ?? null });
    }
    return out;
  }, [plan, held, official, extraCash, rowBySymbol]);

  const runAll = async () => {
    if (!onSwap || run) return;
    setConfirming(false);
    setResult(null);
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      setRun({ index: i + 1, total: steps.length, label: `${st.kind === "sell" ? "Sell" : "Buy"} ${st.symbol}` });
      // No preview here, so the swap must come within a few percent of the market price or it is not sent.
      const floorOut = fairFloor({ side: st.kind, amountIn: Number(st.amount), priceUsd: st.priceUsd, outDecimals: st.kind === "sell" ? 6 : st.decimals });
      if (floorOut === null) {
        setRun(null);
        setResult(`Stopped at step ${i + 1} of ${steps.length}: there is no market price for ${st.symbol} to check the trade against. ${i} step${i === 1 ? "" : "s"} done. Nothing else was traded.`);
        refreshAll();
        return;
      }
      const ok = await onSwap({
        token: st.token,
        symbol: st.symbol,
        decimals: st.decimals,
        direction: st.kind,
        amount: st.amount,
        slippageBps: SLIPPAGE_BPS,
        payAsset: st.kind === "buy" ? "usdc" : "eth",
        receiveAsset: st.kind === "sell" ? "usdc" : "eth",
        counterDecimals: 6,
        floorOut,
        floorMessage: `${st.symbol}: this trade would get you more than ${MAX_UNATTENDED_SHORTFALL_PCT}% less than the market price, so it was not sent. Check it on the Swap page.`,
      });
      if (!ok) {
        setRun(null);
        setResult(`Stopped at step ${i + 1} of ${steps.length} (${st.kind === "sell" ? "sell" : "buy"} ${st.symbol}). ${i} step${i === 1 ? "" : "s"} done. Nothing else was traded. Refresh, then run it again to continue.`);
        refreshAll();
        return;
      }
    }
    setRun(null);
    setResult(`Done: ${steps.length} trade${steps.length === 1 ? "" : "s"} completed.`);
    refreshAll();
  };

  if (!walletAddress) {
    return (
      <section className="rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6 text-center">
        <Wallet className="mx-auto mb-2 text-[var(--brand-text)]" size={22} />
        <h2 className="text-base font-black text-[var(--ink)]">Holdings</h2>
        <p className="mx-auto mt-1 max-w-sm text-xs text-[var(--ink-muted)]">Connect a wallet to see your tokenized stocks as one portfolio, set a target mix and rebalance it.</p>
        {onRequestConnect && (
          <button type="button" onClick={onRequestConnect} className="mt-4 min-h-[44px] rounded-xl bg-[var(--brand)] px-5 text-sm font-bold text-white hover:opacity-90">
            Connect wallet
          </button>
        )}
      </section>
    );
  }

  const unusedStocks = BASE_OFFICIAL_STOCKS.filter((s) => !(s.symbol in draft));
  const liveBaskets = BASKETS.filter((b) => b.symbols.filter((s) => official.has(s)).length >= 2);

  return (
    <section aria-label="My stocks" className="space-y-4">
      <div className="flex items-start justify-between gap-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--brand-soft)] text-[var(--brand-text)]">
            <PieChart size={18} />
          </span>
          <div>
            <h2 className="text-base font-black text-[var(--ink)]">Holdings</h2>
            <p className="text-xs text-[var(--ink-muted)]">
              {held.length === 0 ? "No tokenized stocks in this wallet yet." : `${held.length} stock${held.length === 1 ? "" : "s"} · ${usd(totalUsd)}${lockedUsd > 0 ? ` · ${usd(lockedUsd)} locked as loan security` : ""}`}
            </p>
            {held.length > 0 && <SharePortfolio wallet={walletAddress} cost={cost} holdings={held} />}
          </div>
        </div>
        <button type="button" onClick={refreshAll} aria-label="Refresh holdings" className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)]">
          <RefreshCw size={14} className={holdings.loading ? "animate-spin" : ""} />
        </button>
      </div>

      {walletAddress && <WaitingRewards wallet={walletAddress} version={costVersion} />}

      <IdleUsdc walletAddress={walletAddress} connType={connType} version={costVersion} />

      {earnable.length > 0 && <WhatStocksEarn holdings={earnable} markets={markets} onOpenStock={onOpenStock} />}

      {held.length === 0 ? (
        holdings.loading ? null : <FirstBuy />
      ) : (
        <div className="overflow-hidden rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)]">
          <ul className="divide-y divide-[var(--border-subtle)]">
            {alloc.map((a) => {
              const h = held.find((x) => x.symbol === a.symbol)!;
              const row = rowBySymbol.get(a.symbol);
              const d = driftView?.rows.find((r) => r.symbol === a.symbol);
              return (
                <li key={a.symbol} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 sm:p-4">
                  <TokenLogo address={h.address} symbol={a.symbol} size={32} alt="" />
                  <span className="min-w-[88px]">
                    <span className="block text-sm font-black text-[var(--ink)]">{a.symbol}</span>
                    <span className="block text-[11px] text-[var(--ink-muted)]">{usd(a.valueUsd)}</span>
                    {h.lockedTokens > 0 && <span className="block text-[11px] font-bold text-[var(--brand-text)]">{h.balance > 0 ? "Partly locked" : "Locked"}</span>}
                    <ShareCount token={h.address} tokens={h.balance + h.lockedTokens} className="block text-[11px] text-[var(--ink-muted)]" />
                    <HoldingCost cost={cost} token={h.address} qty={h.balance + h.lockedTokens} priceUsd={h.price} />
                    {walletAddress && h.balance > 0 && <ShareGain wallet={walletAddress} cost={cost} token={h.address} held={h.balance} priceUsd={h.price} />}
                    {returns[a.symbol]?.[30] != null && (
                      <span className={`block text-[11px] font-bold ${(returns[a.symbol]![30] as number) >= 0 ? "text-emerald-600 dark:text-emerald-300" : "text-red-500"}`}>30d {signedPct(returns[a.symbol]![30] as number)}</span>
                    )}
                  </span>
                  <span className="min-w-[120px] flex-1">
                    <span className="flex justify-between text-[11px] font-bold text-[var(--ink-soft)]">
                      <span>{pct(a.weightPct)}</span>
                      {d && <span className={Math.abs(d.driftPts) >= 3 ? "text-amber-600 dark:text-amber-300" : "text-[var(--ink-muted)]"}>target {pct(d.targetPct)}</span>}
                    </span>
                    <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
                      <span className="block h-full rounded-full bg-[var(--brand)]" style={{ width: `${Math.min(100, a.weightPct)}%` }} />
                    </span>
                  </span>
                  <span className="min-w-[96px] text-right text-[11px] text-[var(--ink-muted)]">
                    {row?.bestLendApy ? (
                      <button type="button" onClick={() => onOpenStock(a.symbol)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/10 px-2 py-1 font-bold text-emerald-700 dark:text-emerald-300">
                        <TrendingUp size={11} /> {row.bestLendRewards ? "Rewards" : "Earn"} {row.bestLendApy.toFixed(1)}%
                      </button>
                    ) : (
                      <button type="button" onClick={() => onOpenStock(a.symbol)} className="rounded-lg border border-[var(--border-subtle)] px-2 py-1 font-bold">
                        Markets
                      </button>
                    )}
                    {row?.bestLendApy ? <span className="mt-0.5 block">{row.bestLendRewards ? "USDC via Merkl · can end" : row.bestLendProtocol}</span> : null}
                  </span>
                  <span className="sr-only">{h.balance + h.lockedTokens} tokens</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {onBasketSell && sellable.length > 0 && <SellHoldings tokens={sellable} title="Sell stocks at once" note="Stocks locked as loan security aren't sold." wallet={walletAddress} onSell={onBasketSell} onDone={refreshAll} />}

      <div className="space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 whitespace-nowrap text-sm font-black text-[var(--ink)]">
            <Scale size={15} /> Target mix
          </h3>
          {!editing && (
            <Link href={INDEX_HREF} className="ml-auto inline-flex min-h-[34px] items-center rounded-full bg-[var(--brand)] px-3 text-xs font-bold text-white">
              Build an index
            </Link>
          )}
          {!editing && (
            <button type="button" onClick={() => startEdit()} className="min-h-[34px] rounded-full border border-[var(--border-subtle)] px-3 text-xs font-bold text-[var(--ink-soft)]">
              {targets ? "Edit" : "Set a target"}
            </button>
          )}
        </div>

        {editing ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {liveBaskets.map((b) => (
                <button key={b.id} type="button" onClick={() => startEdit(equalTargets(b.symbols.filter((s) => official.has(s))))} className="min-h-[32px] rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 text-[11px] font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                  {b.title}
                </button>
              ))}
              <button type="button" onClick={() => startEdit(equalTargets(Object.keys(draft)))} className="min-h-[32px] rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 text-[11px] font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                Equal split
              </button>
            </div>
            <ul className="space-y-1.5">
              {Object.keys(draft).map((sym) => (
                <li key={sym} className="flex items-center gap-2">
                  <span className="min-w-[72px] text-sm font-black text-[var(--ink)]">{sym}</span>
                  <input
                    aria-label={`${sym} share in percent`}
                    inputMode="decimal"
                    value={draft[sym]}
                    onChange={(e) => setDraft((d) => ({ ...d, [sym]: e.target.value.replace(/[^0-9.]/g, "").slice(0, 6) }))}
                    className="min-h-[38px] w-20 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 text-center text-sm font-bold text-[var(--ink)]"
                  />
                  <span className="text-xs text-[var(--ink-muted)]">%</span>
                  <button type="button" aria-label={`Remove ${sym}`} onClick={() => setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => k !== sym)))} className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-red-500">
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
            {Object.keys(draft).length < MAX_TARGET_STOCKS && (
              <label className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
                <Plus size={13} />
                <select
                  aria-label="Add a stock"
                  value=""
                  onChange={(e) => e.target.value && setDraft((d) => ({ ...d, [e.target.value]: "5" }))}
                  className="min-h-[36px] flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 text-xs font-bold text-[var(--ink)]"
                >
                  <option value="">Add a stock…</option>
                  {unusedStocks.map((s) => (
                    <option key={s.symbol} value={s.symbol}>
                      {s.symbol} — {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {draftError && (
              <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                {draftError}
              </p>
            )}
            <div className="flex gap-2">
              <button type="button" disabled={draftError !== null} onClick={save} className="min-h-[40px] flex-1 rounded-xl bg-[var(--brand)] text-sm font-bold text-white disabled:opacity-40">
                Save target
              </button>
              <button type="button" onClick={() => setEditing(false)} className="min-h-[40px] rounded-xl border border-[var(--border-subtle)] px-4 text-sm font-bold text-[var(--ink-soft)]">
                Cancel
              </button>
              {targets && (
                <button type="button" onClick={clear} className="min-h-[40px] rounded-xl px-3 text-xs font-bold text-red-500">
                  Remove
                </button>
              )}
            </div>
          </div>
        ) : targets ? (
          <p className="text-xs text-[var(--ink-muted)]">
            {Object.entries(targets)
              .map(([s, p]) => `${s} ${p}%`)
              .join(" · ")}
            {rules && ` · These are shares of the stock part; your index also keeps ${pct(rules.cashPct)} as cash, and no company above ${rules.maxPct}%.`}
          </p>
        ) : (
          <p className="text-xs text-[var(--ink-muted)]">Pick the share you want in each stock. We show how far you have drifted and the trades that bring you back.</p>
        )}
        {!editing && mix30 && mix30.returnPct !== null && (
          <p className={`text-xs font-bold ${mix30.returnPct >= 0 ? "text-emerald-600 dark:text-emerald-300" : "text-red-500"}`}>
            This mix over the last 30 days: {signedPct(mix30.returnPct)}
            <span className="font-normal text-[var(--ink-muted)]"> if you had held it, from DEX pool prices ({Math.round(mix30.covered)}% of it has history). Past results don&apos;t predict future ones.</span>
          </p>
        )}
      </div>

      {result && (
        <p role="status" className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3 text-xs font-semibold text-[var(--ink)]">
          {result}
        </p>
      )}

      {targets && plan && (
        <div className="space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-[var(--ink)]">Rebalance</h3>
            <label className="flex items-center gap-2 text-xs font-bold text-[var(--ink-soft)]">
              Add USDC
              <input
                aria-label="Extra USDC to invest"
                inputMode="decimal"
                value={cash}
                placeholder="0"
                onChange={(e) => setCash(e.target.value.replace(/[^0-9.]/g, "").slice(0, 8))}
                className="min-h-[36px] w-20 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 text-center text-sm font-bold text-[var(--ink)]"
              />
            </label>
          </div>
          {breaches.length > 0 && rules && (
            <ul role="alert" className="space-y-1 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-semibold text-[var(--ink)]">
              {breaches.map((b) => (
                <li key={b.symbol}>
                  {b.symbol} is now {pct(b.nowPct)} of your index, above your {rules.maxPct}% limit.
                </li>
              ))}
            </ul>
          )}
          {rules && extraCash > 0 && (
            <p className="text-[11px] text-[var(--ink-muted)]">
              Your index keeps {pct(rules.cashPct)} as cash, so {usd(investCash)} of the added USDC is invested.
            </p>
          )}
          {plan.lockedOut && borrow.account && (
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-[var(--ink)]">
              {plan.lockedOut.join(", ")} {plan.lockedOut.length === 1 ? "is" : "are"} locked as loan security, so only what is in your wallet can be sold. Unlock below to rebalance fully.
            </p>
          )}
          {!borrow.account ? (
            <p role="status" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2 text-xs font-semibold text-[var(--ink-muted)]">
              {borrow.failed ? "Couldn't check for locked stocks, so rebalancing is paused. Press refresh to try again." : "Checking for locked stocks…"}
            </p>
          ) : plan.totalUsd <= 0 ? (
            <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2 text-xs font-semibold text-[var(--ink-muted)]">
              {holdings.loading ? "Reading your wallet…" : "You don't hold any of these stocks yet. Add USDC above to see what to buy."}
            </p>
          ) : plan.balanced && plan.lockedOut ? null : plan.balanced ? (
            <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              You are within 3 points of your target. Nothing to do.
            </p>
          ) : (
            <>
              <p className="text-xs text-[var(--ink-muted)]">
                Your biggest gap is {plan.maxDriftPts.toFixed(1)} points. Do the sells first, then the buys. Each trade opens Swap with the amount filled in.
              </p>
              <ul className="space-y-1.5">
                {plan.sells.map((l) => {
                  const h = held.find((x) => x.symbol === l.symbol);
                  const qty = h && h.price && h.price > 0 ? Math.min(h.balance, l.usd / h.price) : null;
                  return (
                    <li key={`s-${l.symbol}`} className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/60 p-2.5">
                      <span className="rounded-md bg-red-500/10 px-1.5 py-0.5 text-[10px] font-black uppercase text-red-600 dark:text-red-300">Sell</span>
                      <span className="flex-1 text-sm font-black text-[var(--ink)]">{l.symbol}</span>
                      <span className="text-sm font-bold text-[var(--ink)]">{usd(l.usd)}</span>
                      {h && qty ? (
                        <Link href={buildSwapLink({ sell: h.address, buy: USDC_BASE, amount: qty.toFixed(6) })} className="inline-flex min-h-[38px] items-center rounded-xl bg-[var(--brand)] px-3 text-xs font-bold text-white">
                          Sell
                        </Link>
                      ) : (
                        <span className="text-[11px] text-[var(--ink-muted)]">no price</span>
                      )}
                    </li>
                  );
                })}
                {plan.buys.map((l) => {
                  const s = official.get(l.symbol);
                  return (
                    <li key={`b-${l.symbol}`} className="flex items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/60 p-2.5">
                      <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-black uppercase text-emerald-600 dark:text-emerald-300">Buy</span>
                      <span className="flex-1 text-sm font-black text-[var(--ink)]">{l.symbol}</span>
                      <span className="text-sm font-bold text-[var(--ink)]">{usd(l.usd)}</span>
                      {s && (
                        <Link href={buildSwapLink({ sell: USDC_BASE, buy: s.address, amount: l.usd.toFixed(2) })} className="inline-flex min-h-[38px] items-center rounded-xl bg-[var(--brand)] px-3 text-xs font-bold text-white">
                          Buy
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
              {plan.note && <p className="text-[11px] text-[var(--ink-muted)]">{plan.note}</p>}
              {onSwap && steps.length > 0 && !run && !confirming && (
                <button type="button" onClick={() => setConfirming(true)} className="min-h-[44px] w-full rounded-xl bg-[var(--brand)] text-sm font-bold text-white hover:opacity-90">
                  Rebalance now ({steps.length} trade{steps.length === 1 ? "" : "s"})
                </button>
              )}
              {confirming && (
                <div role="alertdialog" aria-label="Confirm rebalance" className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3">
                  <p className="text-xs font-bold text-[var(--ink)]">This runs {steps.length} swap{steps.length === 1 ? "" : "s"} in order. Your wallet asks you to confirm each one.</p>
                  <ul className="space-y-0.5 text-[11px] text-[var(--ink-muted)]">
                    {steps.map((st, i) => (
                      <li key={`${st.kind}-${st.symbol}`}>
                        {i + 1}. {st.kind === "sell" ? "Sell" : "Buy"} {st.symbol} about {usd(st.usd)} (up to {SLIPPAGE_BPS / 100}% slippage)
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-[var(--ink-muted)]">Not one single transaction: if one fails, it stops and the rest stay untraded. Prices can move between steps. A trade that would get you more than {MAX_UNATTENDED_SHORTFALL_PCT}% less than the market price is not sent.</p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void runAll()} className="min-h-[40px] flex-1 rounded-xl bg-[var(--brand)] text-sm font-bold text-white">
                      Confirm and start
                    </button>
                    <button type="button" onClick={() => setConfirming(false)} className="min-h-[40px] rounded-xl border border-[var(--border-subtle)] px-4 text-sm font-bold text-[var(--ink-soft)]">
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              {run && (
                <p role="status" className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2 text-xs font-bold text-[var(--ink)]">
                  <Loader2 size={14} className="animate-spin" /> Step {run.index} of {run.total}: {run.label}. Confirm in your wallet.
                </p>
              )}
            </>
          )}
        </div>
      )}

      <IndexBorrowCard walletAddress={walletAddress} connType={connType} preferred={targets ? Object.keys(targets) : null} borrow={borrow} />
      <TradeHistory cost={cost} wallet={walletAddress} />
    </section>
  );
}
