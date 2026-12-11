"use client";

import React, { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  AlertTriangle,
  ArrowDownUp,
  BadgeCheck,
  Calculator,
  ChevronDown,
  Coins,
  ExternalLink,
  HandCoins,
  Layers,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { NormalizedMarket } from "@/lib/lending/discovery/types";
import type { AssetMarketRow } from "@/lib/lending/asset-row";
import { knownCategories } from "@/lib/stocks/tokenized-stocks-registry";
import type { SmartVaultTarget } from "@/components/lending/SmartVaultDrawer";
import {
  averageLabel,
  borrowCapacity,
  classifyStockMarket,
  groupMarketsByStock,
  isApyUnreliable,
  marketDepthUsd,
  topLendingMarket,
  yearlyEarnings,
  type StockMarketGroup,
  type StockMarketKind,
  venueLabel,
} from "@/lib/lending/stock-market-groups";
import BodyPortal from "@/components/ui/BodyPortal";
import ActivePill from "@/components/ui/motion/ActivePill";
import TokenLogo from "@/components/ui/TokenLogo";
import { CELL, CELLS } from "@/components/profile/ProfileBox";
import { SmallPoolBadge, SmallPoolNote, isSmallPoolUsd } from "./SmallPool";

type Mode = "all" | StockMarketKind;
type Sort = "earn" | "borrow" | "ltv" | "depth" | "price" | "name";
type GroupMarket = StockMarketGroup["markets"][number];

const MODES: Array<{ id: Mode; label: string; icon: React.ElementType }> = [
  { id: "all", label: "All", icon: Layers },
  { id: "lend", label: "Earn on stock", icon: Coins },
  { id: "borrow", label: "Borrow USDC", icon: HandCoins },
  { id: "lp", label: "Liquidity pools", icon: Sparkles },
];

const KIND_LABEL: Record<StockMarketKind, string> = { borrow: "Borrow", lend: "Lend", lp: "Pool" };
const KIND_STYLE: Record<StockMarketKind, string> = {
  borrow: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  lend: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  lp: "bg-[var(--brand-soft)] text-[var(--brand-text)]",
};

const usd = (n: number) => {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
};
const pct = (n?: number | null) => (n == null || !Number.isFinite(n) ? "—" : `${n.toFixed(n >= 100 ? 0 : 2)}%`);
const priceLine = (row?: AssetMarketRow) =>
  [row?.priceUsd != null ? `$${row.priceUsd.toFixed(2)}` : null, (row?.walletBalance ?? 0) > 0 ? `you hold ${row!.walletBalance!.toFixed(3)}` : null]
    .filter(Boolean)
    .join(" · ");

/**
 * Verified stock markets on Base, one row per stock: best yield, cheapest borrow, max LTV and
 * depth across every protocol, with filters, a calculator, and side-by-side compare.
 * Every market here is verified by contract address against Base's official stock registry.
 */
/** Stocks shown before "Show all", so a phone page stays short. */
const FIRST_STOCKS = 8;
/** Markets shown when a stock opens, before "Show more". */
const FIRST_MARKETS = 4;

const SOURCE_NAMES: Record<string, string> = { aave_v4: "Aave V4", uniswap_v3: "Uniswap V3", uniswap_v4: "Uniswap V4", pancakeswap: "PancakeSwap", ipor: "IPOR" };
const sourceName = (key: string) => SOURCE_NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ");

export default function StockMarketsExplorer({
  markets,
  rows,
  loading,
  isConnected,
  showAllStocks,
  onToggleShowAllStocks,
  protocolErrors,
  onRetryProtocol,
  onOpenStock,
  onAction,
  onSmart,
}: {
  markets: NormalizedMarket[];
  /** Price, sector and wallet balance per stock, including stocks without a market. */
  rows: AssetMarketRow[];
  loading?: boolean;
  isConnected: boolean;
  showAllStocks: boolean;
  onToggleShowAllStocks: (show: boolean) => void;
  protocolErrors: Record<string, string>;
  onRetryProtocol: () => void;
  /** The stock's full comparison, with the wallet's position. */
  onOpenStock: (symbol: string) => void;
  /** In-app action (Morpho borrow, single-stock vault deposit). */
  onAction: (market: NormalizedMarket, action: "borrow" | "supply") => void;
  /** In-app Smart Deposit for pair vaults, and "Get {stock}" before single-stock markets. */
  onSmart?: (target: SmartVaultTarget) => void;
}) {
  const reduce = useReducedMotion();
  // Best managed pair vault per stock: Aerodrome-only pools route users here in-app.
  const pairVaultBySymbol = useMemo(() => {
    const map = new Map<string, NormalizedMarket>();
    for (const m of markets) {
      if (m.protocol !== "beefy" || classifyStockMarket(m) !== "lp" || m.canSupply === false || !m.contractAddress) continue;
      const sym = (m.collateralAsset ?? m.supplyAsset).symbol;
      const prev = map.get(sym);
      if (!prev || marketDepthUsd(m) > marketDepthUsd(prev)) map.set(sym, m);
    }
    return map;
  }, [markets]);
  const [mode, setMode] = useState<Mode>("all");
  const [query, setQuery] = useState("");
  const [venue, setVenue] = useState<string | null>(null);
  // Deepest first: ranking by rate would put small, volatile pool vaults on top.
  const [sort, setSort] = useState<Sort>("depth");
  const [showSmall, setShowSmall] = useState(false);
  const [showEveryStock, setShowEveryStock] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [sector, setSector] = useState("all");
  const [onlyHoldings, setOnlyHoldings] = useState(false);
  const sectors = useMemo(() => knownCategories(rows.map((r) => r.category.toLowerCase())), [rows]);
  const rowByAddress = useMemo(() => new Map(rows.map((r) => [r.address.toLowerCase(), r])), [rows]);

  const allGroups = useMemo(() => groupMarketsByStock(markets, showSmall ? 0 : 1000), [markets, showSmall]);
  const venues = useMemo(() => [...new Set(allGroups.flatMap((g) => g.venues))].sort(), [allGroups]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (symbol: string, name: string, address: string) => {
      const row = rowByAddress.get(address.toLowerCase());
      if (sector !== "all" && row?.category.toLowerCase() !== sector) return false;
      if (onlyHoldings && !((row?.walletBalance ?? 0) > 0)) return false;
      return !q || [symbol, name, row?.category ?? ""].some((v) => v.toLowerCase().includes(q)) || address.toLowerCase() === q;
    };
  }, [query, sector, onlyHoldings, rowByAddress]);

  const groups = useMemo(() => {
    // Narrow to the protocol before grouping, so each stock's best rates are that protocol's.
    const inVenue = venue ? markets.filter((m) => venueLabel(m) === venue) : markets;
    const price = (g: StockMarketGroup) => rowByAddress.get(g.address.toLowerCase())?.priceUsd ?? -1;
    const list = groupMarketsByStock(inVenue, showSmall ? 0 : 1000)
      .map((g) => ({ ...g, markets: g.markets.filter((m) => mode === "all" || m.kind === mode) }))
      .filter((g) => g.markets.length > 0 && matches(g.symbol, g.name, g.address));
    const key = (g: StockMarketGroup) =>
      sort === "earn"
        ? -(g.bestEarn?.supplyApy ?? -1)
        : sort === "borrow"
          ? g.bestBorrow?.borrowApr ?? 999
          : sort === "ltv"
            ? -g.maxLtv
            : sort === "price"
              ? -price(g)
              : -g.totalDepthUsd;
    return list.sort((a, b) => (sort === "name" ? a.symbol.localeCompare(b.symbol) : key(a) - key(b)));
  }, [markets, mode, venue, showSmall, sort, matches, rowByAddress]);

  // Stocks with no market at all, listed when asked for.
  const unlisted = useMemo(() => {
    if (!showAllStocks || mode !== "all" || venue) return [];
    const listed = new Set(groupMarketsByStock(markets).map((g) => g.address.toLowerCase()));
    return rows
      .filter((r) => !listed.has(r.address.toLowerCase()) && matches(r.symbol, r.name, r.address))
      .sort((a, b) => (sort === "price" ? (b.priceUsd ?? -1) - (a.priceUsd ?? -1) : a.symbol.localeCompare(b.symbol)));
  }, [showAllStocks, mode, venue, markets, rows, matches, sort]);
  // Names only: a slow source is retried on the next refresh, so its raw error text is noise.
  const failed = Object.entries(protocolErrors)
    .filter(([, error]) => Boolean(error))
    .map(([key]) => sourceName(key));

  const stats = useMemo(() => {
    const flat = allGroups.flatMap((g) => g.markets);
    const earn = topLendingMarket(flat);
    const borrow = flat
      .filter((m) => m.kind === "borrow" && (m.liquidityUsd || 0) > 0 && (m.borrowApr ?? 0) > 0)
      .sort((a, b) => (a.borrowApr ?? 99) - (b.borrowApr ?? 99))[0];
    return {
      stocks: allGroups.length,
      markets: flat.length,
      venues: venues.length,
      depth: flat.reduce((s, m) => s + (m.sharedDepth ? 0 : marketDepthUsd(m)), 0),
      earn,
      borrow,
    };
  }, [allGroups, venues]);

  const toggleCompare = (sym: string) =>
    setCompare((c) => (c.includes(sym) ? c.filter((x) => x !== sym) : c.length >= 3 ? c : [...c, sym]));
  const compared = allGroups.filter((g) => compare.includes(g.symbol));

  return (
    <section className="space-y-4">
      {failed.length > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--ink-muted)]">
          <AlertTriangle size={13} className="shrink-0" aria-hidden />
          <span>
            {failed.join(", ")} didn&apos;t answer in time. Their pools appear on the next refresh, every 20 seconds.
          </span>
          <button type="button" onClick={onRetryProtocol} className="cursor-pointer font-bold text-[var(--ink)] underline underline-offset-2">
            Try now
          </button>
        </p>
      )}

      {/* Summary */}
      <div className={`${CELLS} grid-cols-2 lg:grid-cols-4`}>
        {[
          { label: "Stocks", value: String(stats.stocks), note: `${stats.markets} verified markets`, icon: BadgeCheck, color: "#4C82FF" },
          {
            label: "Top lending APY",
            value: pct(stats.earn?.supplyApy),
            note: stats.earn ? `${(stats.earn.collateralAsset ?? stats.earn.supplyAsset).symbol} · ${stats.earn.venue}${stats.earn.rewardsOnly ? " rewards, can end" : ""}` : "No plain lending market now",
            icon: Coins,
            color: "#10B981",
          },
          {
            label: "Cheapest borrow",
            value: pct(stats.borrow?.borrowApr),
            note: stats.borrow ? `${stats.borrow.collateralAsset?.symbol} · ${venueLabel(stats.borrow)}` : "No live borrow liquidity",
            icon: HandCoins,
            color: "#8B5CF6",
          },
          { label: "Total depth", value: usd(stats.depth), note: `${stats.venues} protocols`, icon: Layers, color: "#F59E0B" },
        ].map((s) => (
          <div key={s.label} className={CELL}>
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--ink-muted)]">
              <s.icon size={13} aria-hidden className="shrink-0" /> <span className="min-w-0 truncate">{s.label}</span>
            </p>
            <p className="text-xl font-black tabular-nums text-[var(--ink)] sm:text-2xl">{loading && !stats.markets ? "…" : s.value}</p>
            <p className="truncate text-xs text-[var(--ink-muted)]">{s.note}</p>
          </div>
        ))}
      </div>

      {/* Controls */}
      <div className="space-y-3">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div role="tablist" aria-label="What do you want to do?" className="flex gap-1 overflow-x-auto rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] p-1 no-scrollbar">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={mode === m.id}
                onClick={() => setMode(m.id)}
                className={`relative isolate flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
                  mode === m.id ? "text-white" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                {mode === m.id && <ActivePill layoutId="stock-markets-mode" className="bg-[var(--brand)]" />}
                <m.icon size={13} /> {m.label}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <label className="relative flex-1 lg:w-56 lg:flex-none">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-dim)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search a stock, sector or address"
                aria-label="Search stocks"
                className="w-full rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] py-2 pl-8 pr-3 text-xs text-[var(--ink)] outline-none focus:border-[var(--brand)]"
              />
            </label>
            <label className="relative">
              <ArrowDownUp size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-dim)]" />
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as Sort)}
                aria-label="Sort"
                className="cursor-pointer appearance-none rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] py-2 pl-8 pr-4 text-xs font-bold text-[var(--ink)] outline-none"
              >
                <option value="earn">Best yield</option>
                <option value="borrow">Cheapest borrow</option>
                <option value="ltv">Highest borrow limit</option>
                <option value="depth">Deepest</option>
                <option value="price">Highest price</option>
                <option value="name">Name A to Z</option>
              </select>
            </label>
          </div>
        </div>
        <details className="group">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 text-xs font-bold text-[var(--brand-text)]">
          More filters{venue ? `: ${venue}` : ""}
          <ChevronDown size={14} aria-hidden className="transition group-open:rotate-180" />
        </summary>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => setVenue(null)}
            className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
              !venue ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand-text)]" : "border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
            }`}
          >
            All protocols
          </button>
          {venues.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setVenue(venue === v ? null : v)}
              className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                venue === v ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand-text)]" : "border-[var(--border-subtle)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {v}
            </button>
          ))}
          {sectors.length > 0 && (
            <select
              value={sector}
              onChange={(e) => setSector(e.target.value)}
              aria-label="Sector"
              className="ml-auto min-h-[32px] cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2.5 text-[11px] font-bold capitalize text-[var(--ink)]"
            >
              <option value="all">All sectors</option>
              {sectors.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
          {[
            { label: "Show all stocks", checked: showAllStocks, set: onToggleShowAllStocks, show: true },
            { label: "Holdings only", checked: onlyHoldings, set: setOnlyHoldings, show: isConnected },
            { label: "Show markets under $1K", checked: showSmall, set: setShowSmall, show: true },
          ]
            .filter((t) => t.show)
            .map((t) => (
              <label key={t.label} className="flex min-h-[32px] cursor-pointer select-none items-center gap-1.5 text-[11px] font-semibold text-[var(--ink-muted)]">
                <input type="checkbox" checked={t.checked} onChange={(e) => t.set(e.target.checked)} className="accent-[var(--brand)]" />
                {t.label}
              </label>
            ))}
        </div>
        </details>
      </div>

      <p className="text-xs text-[var(--ink-muted)]">
        &quot;Best yield&quot; on a pool is recent fees and rewards stretched over a year. It changes daily, and the deposit can be worth less if the price moves.
      </p>

      {/* Stocks */}
      {loading && allGroups.length === 0 ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-[var(--surface-2)]" />
          ))}
        </div>
      ) : groups.length === 0 && unlisted.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-8 text-center text-sm text-[var(--ink-muted)]">
          No stocks match. Try another filter{showAllStocks ? "" : " or show all stocks"}{showSmall ? "" : " and markets under $1K"}.
        </div>
      ) : (
        <>
        <ul className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl border border-[var(--border-subtle)]">
          {(showEveryStock || query.trim() ? groups : groups.slice(0, FIRST_STOCKS)).map((g) => {
            const isOpen = open === g.symbol;
            const inCompare = compare.includes(g.symbol);
            return (
              <li key={g.address} className={`bg-[var(--surface)] transition-colors ${isOpen ? "bg-[var(--surface-2)]" : ""}`}>
                <div className="flex items-center gap-3 p-3 sm:p-4">
                  <button
                    type="button"
                    onClick={() => setOpen(isOpen ? null : g.symbol)}
                    aria-expanded={isOpen}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                  >
                    <TokenLogo src={g.logo} address={g.address} symbol={g.symbol} size={38} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="text-sm font-black text-[var(--ink)] sm:text-base">{g.symbol}</span>
                        <BadgeCheck size={14} className="shrink-0 text-[var(--brand-text)]" aria-label="On Base's official registry" />
                      </span>
                      <span className="block truncate text-[11px] text-[var(--ink-muted)]">{g.name}</span>
                      {priceLine(rowByAddress.get(g.address.toLowerCase())) && (
                        <span className="block break-words font-mono text-[11px] text-[var(--ink)]">{priceLine(rowByAddress.get(g.address.toLowerCase()))}</span>
                      )}
                      <span className="mt-1 flex flex-wrap gap-1">
                        {rowByAddress.get(g.address.toLowerCase())?.isNew && (
                          <span className="rounded-full bg-[var(--brand-soft)] px-1.5 py-0.5 text-[11px] font-black text-[var(--brand-text)]">NEW</span>
                        )}
                        {rowByAddress.get(g.address.toLowerCase())?.riskFlags?.includes("UNKNOWN_ORACLE") && (
                          <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-amber-600 dark:text-amber-400" title="Unknown oracle: borrowing disabled">
                            <AlertTriangle size={11} /> oracle
                          </span>
                        )}
                        {g.kinds.map((k) => (
                          <span key={k} className={`rounded-full px-1.5 py-0.5 text-[11px] font-black uppercase ${KIND_STYLE[k]}`}>{KIND_LABEL[k]}</span>
                        ))}
                      </span>
                    </span>
                    <span className="hidden min-w-[96px] text-right sm:block">
                      <span className="block text-[11px] font-semibold text-[var(--ink-muted)]">Best yield</span>
                      <span className="block font-mono text-base font-black text-emerald-600 dark:text-emerald-400">{pct(g.bestEarn?.supplyApy)}</span>
                      <span className="block truncate text-[11px] text-[var(--ink-dim)]">
                        {g.bestEarn ? `${g.bestEarn.venue}${g.bestEarn.kind === "lp" ? " · trading pool" : g.bestEarn.strategy ? " · strategy" : ""}` : "—"}
                      </span>
                      {g.bestEarn?.average && <span className="block text-[11px] text-[var(--ink-muted)]">{averageLabel(g.bestEarn.average)}</span>}
                    </span>
                    <span className="hidden min-w-[96px] text-right md:block">
                      <span className="block text-[11px] font-semibold text-[var(--ink-muted)]">Borrow USDC</span>
                      <span className="block font-mono text-base font-black text-violet-600 dark:text-violet-400">{pct(g.bestBorrow?.borrowApr)}</span>
                      <span className="block text-[11px] text-[var(--ink-dim)]">{g.maxLtv ? `borrow up to ${g.maxLtv.toFixed(0)}% of value` : "—"}</span>
                    </span>
                    <span className="min-w-[72px] text-right">
                      <span className="block text-[11px] font-semibold text-[var(--ink-muted)]">Depth</span>
                      <span className="block font-mono text-sm font-black text-[var(--ink)]">{usd(g.totalDepthUsd)}</span>
                      <span className="block text-[11px] text-[var(--ink-dim)]">
                        {g.markets.length} {g.markets.length === 1 ? "market" : "markets"}
                      </span>
                    </span>
                    <ChevronDown size={16} className={`shrink-0 text-[var(--ink-dim)] transition-transform ${isOpen ? "rotate-180" : ""}`} />
                  </button>
                  <label className="flex shrink-0 cursor-pointer flex-col items-center gap-0.5 text-[11px] font-bold uppercase text-[var(--ink-muted)]" title="Compare up to 3 stocks">
                    <input
                      type="checkbox"
                      checked={inCompare}
                      disabled={!inCompare && compare.length >= 3}
                      onChange={() => toggleCompare(g.symbol)}
                      className="h-4 w-4 accent-[var(--brand)]"
                      aria-label={`Compare ${g.symbol}`}
                    />
                    Compare
                  </label>
                </div>

                {/* phone metrics */}
                <div className="grid grid-cols-2 gap-2 px-3 pb-3 sm:hidden">
                  <div className="rounded-xl bg-[var(--surface-2)] px-2.5 py-1.5">
                    <p className="text-[11px] text-[var(--ink-muted)]">Best yield{g.bestEarn?.kind === "lp" ? " · trading pool" : g.bestEarn?.strategy ? " · strategy" : ""}</p>
                    <p className="font-mono text-sm font-black text-emerald-600 dark:text-emerald-400">{pct(g.bestEarn?.supplyApy)}</p>
                    {g.bestEarn?.average && <p className="text-[11px] text-[var(--ink-muted)]">{averageLabel(g.bestEarn.average)}</p>}
                  </div>
                  <div className="rounded-xl bg-[var(--surface-2)] px-2.5 py-1.5">
                    <p className="text-[11px] text-[var(--ink-muted)]">Borrow rate · up to</p>
                    <p className="font-mono text-sm font-black text-violet-600 dark:text-violet-400">
                      {pct(g.bestBorrow?.borrowApr)} {g.maxLtv ? <span className="text-[var(--ink-muted)]">· {g.maxLtv.toFixed(0)}%</span> : null}
                    </p>
                  </div>
                </div>

                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      initial={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={reduce ? { opacity: 1 } : { height: "auto", opacity: 1 }}
                      exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      transition={{ duration: 0.25 }}
                      className="border-t border-[var(--border-subtle)]"
                    >
                      <StockDetail group={g} onAction={onAction} onSmart={onSmart} pairVault={pairVaultBySymbol.get(g.symbol)} />
                      {rowByAddress.has(g.address.toLowerCase()) && (
                        <button
                          type="button"
                          onClick={() => onOpenStock(g.symbol)}
                          className="mx-3 mb-3 flex min-h-[44px] w-[calc(100%-1.5rem)] cursor-pointer items-center justify-center rounded-xl border border-[var(--brand)]/40 text-xs font-bold text-[var(--brand-text)] hover:bg-[var(--brand-soft)] sm:mx-4 sm:w-[calc(100%-2rem)]"
                        >
                          Full comparison and your position
                        </button>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </li>
            );
          })}
        </ul>
        {!showEveryStock && !query.trim() && groups.length > FIRST_STOCKS && (
          <button type="button" onClick={() => setShowEveryStock(true)} className="mx-auto flex min-h-11 cursor-pointer items-center rounded-xl border border-[var(--border-subtle)] px-5 text-sm font-bold text-[var(--brand-text)] hover:border-[var(--brand)]">
            Show all {groups.length} stocks
          </button>
        )}
        </>
      )}

      {unlisted.length > 0 && (
        <ul aria-label="Stocks without a market yet" className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)]">
          {unlisted.map((r) => (
            <li key={r.address}>
              <button type="button" onClick={() => onOpenStock(r.symbol)} className="flex min-h-[56px] w-full cursor-pointer items-center gap-3 px-3 py-2 text-left hover:bg-[var(--surface-2)] sm:px-4">
                <TokenLogo address={r.address} symbol={r.symbol} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-black text-[var(--ink)]">{r.symbol}</span>
                  <span className="block truncate text-[11px] text-[var(--ink-muted)]">{r.name}</span>
                </span>
                <span className="text-right">
                  <span className="block font-mono text-[11px] text-[var(--ink)]">{priceLine(r) || "—"}</span>
                  <span className="block text-[11px] text-[var(--ink-dim)]">{r.hasLendingMarket ? "Details" : "No market yet"}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <VerificationNote />

      <BodyPortal>
      {/* Compare tray */}
      <AnimatePresence>
        {compare.length > 0 && (
          <motion.div
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom,0px)+86px)] z-40 mx-auto flex max-w-xl items-center gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)]/95 p-2.5 shadow-2xl backdrop-blur-md lg:bottom-6"
          >
            <Scale size={16} className="ml-1 shrink-0 text-[var(--brand-text)]" />
            <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto no-scrollbar">
              {compare.map((s) => (
                <span key={s} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--surface-2)] px-2 py-1 text-[11px] font-bold text-[var(--ink)]">
                  {s}
                  <button type="button" aria-label={`Remove ${s}`} onClick={() => toggleCompare(s)} className="cursor-pointer text-[var(--ink-dim)] hover:text-[var(--ink)]">
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
            <button
              type="button"
              disabled={compare.length < 2}
              onClick={() => setCompareOpen(true)}
              className="shrink-0 cursor-pointer rounded-xl bg-[var(--brand)] px-3.5 py-2 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              Compare {compare.length}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {compareOpen && compared.length >= 2 && (
          <ComparePanel groups={compared} onClose={() => setCompareOpen(false)} />
        )}
      </AnimatePresence>
      </BodyPortal>
    </section>
  );
}

// ─────────────────────────── expanded stock ───────────────────────────

function StockDetail({
  group,
  onAction,
  onSmart,
  pairVault,
}: {
  group: StockMarketGroup;
  onAction: (market: NormalizedMarket, action: "borrow" | "supply") => void;
  onSmart?: (target: SmartVaultTarget) => void;
  pairVault?: NormalizedMarket;
}) {
  const [amount, setAmount] = useState("1000");
  const [showAll, setShowAll] = useState(false);
  const amt = parseFloat(amount) || 0;
  // A pool's rate is a day or so of fees stretched over a year, so it is never turned into dollars.
  const earn = group.bestEarn && group.bestEarn.kind !== "lp" ? yearlyEarnings(amt, group.bestEarn.supplyApy) : null;
  const cap = borrowCapacity(amt, group.maxLtv, group.bestBorrow?.borrowApr ?? 0);
  // Largest first, plus the best rate to earn and to borrow, so folding never hides the headline numbers.
  const shown = showAll ? group.markets : group.markets.filter((m, i) => i < FIRST_MARKETS || m === group.bestEarn || m === group.bestBorrow);

  return (
    <div className="space-y-3 p-3 sm:p-4">
      {/* Markets */}
      {shown.some((m) => m.kind !== "borrow" && isSmallPoolUsd(marketDepthUsd(m))) && <SmallPoolNote />}
      <ul className="space-y-2">
        {shown.map((m) => (
          <MarketRow key={`${m.protocol}-${m.marketId}`} m={m} onAction={onAction} onSmart={onSmart} pairVault={pairVault} />
        ))}
      </ul>
      {shown.length < group.markets.length && (
        <button type="button" onClick={() => setShowAll(true)} className="mx-auto flex min-h-11 cursor-pointer items-center rounded-xl border border-[var(--border-subtle)] px-5 text-sm font-bold text-[var(--brand-text)] hover:border-[var(--brand)]">
          Show {group.markets.length - shown.length} more ways to earn or borrow
        </button>
      )}

      {/* Calculator */}
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-3">
        <p className="flex items-center gap-1.5 text-xs font-black text-[var(--ink)]">
          <Calculator size={14} className="text-[var(--brand-text)]" /> What could {group.symbol} do for you?
        </p>
        <div className="mt-2 flex items-center gap-2">
          <span className="text-xs text-[var(--ink-muted)]">With</span>
          <div className="relative w-32">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-[var(--ink-dim)]">$</span>
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              inputMode="decimal"
              aria-label="Amount in dollars"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] py-1.5 pl-5 pr-2 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--brand)]"
            />
          </div>
          <span className="text-xs text-[var(--ink-muted)]">of {group.symbol}</span>
        </div>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl bg-[var(--surface)] p-2.5 text-xs">
            <p className="text-[var(--ink-muted)]">Earn per year (best yield)</p>
            <p className="font-mono text-lg font-black text-emerald-600 dark:text-emerald-400">{earn != null ? usd(earn) : "—"}</p>
            <p className="text-[11px] text-[var(--ink-dim)]">{group.bestEarn ? `${pct(group.bestEarn.supplyApy)} on ${group.bestEarn.venue}` : "No earning market"}</p>
            {group.bestEarn?.strategy && (
              <p className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">Managed strategy or reward campaign: read its note above. The rate can change or turn negative.</p>
            )}
            {group.bestEarn?.kind === "lp" && (
              <p className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">Pool vault: this rate changes quickly and the deposit can lose value.</p>
            )}
          </div>
          <div className="rounded-xl bg-[var(--surface)] p-2.5 text-xs">
            <p className="text-[var(--ink-muted)]">Borrow USDC, comfortably</p>
            <p className="font-mono text-lg font-black text-violet-600 dark:text-violet-400">{cap.max ? usd(cap.safe) : "—"}</p>
            <p className="text-[11px] text-[var(--ink-dim)]">
              {cap.max ? `max ${usd(cap.max)} · ~${usd(cap.yearlyInterestOnSafe)}/yr interest` : "No borrow market"}
            </p>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-[var(--ink-dim)]">Estimates from today&apos;s rates; rates change. Borrowing at half the max keeps a wide buffer before liquidation.</p>
      </div>
    </div>
  );
}

function MarketRow({
  m,
  onAction,
  onSmart,
  pairVault,
}: {
  m: GroupMarket;
  onAction: (market: NormalizedMarket, action: "borrow" | "supply") => void;
  onSmart?: (target: SmartVaultTarget) => void;
  pairVault?: NormalizedMarket;
}) {
  const small = marketDepthUsd(m) < 1000;
  const unreliable = isApyUnreliable(m);
  const stock = m.collateralAsset ?? m.supplyAsset;
  const openVault = (v: NormalizedMarket) =>
    onSmart?.({
      mode: "lp",
      vault: v.contractAddress as `0x${string}`,
      stockSymbol: stock.symbol,
      apy: v.supplyApy,
      venue: "Beefy on Aerodrome",
      sourceLink: v.sourceLink,
    });
  // LP: Beefy pair vaults deposit in-app; Aerodrome-only pools hand off to the same stock's vault.
  const smartLp = m.kind === "lp" && !m.externalOnly && onSmart ? (m.protocol === "beefy" && m.contractAddress && m.canSupply !== false ? (m as NormalizedMarket) : pairVault) : undefined;
  const lpViaVault = !!smartLp && smartLp !== (m as NormalizedMarket);
  // Single-stock markets need the stock first.
  const getStock =
    m.kind !== "lp" && onSmart && /^0x[0-9a-fA-F]{40}$/.test(stock.address)
      ? () =>
          onSmart({
            mode: "get",
            token: stock.address as `0x${string}`,
            symbol: stock.symbol,
            decimals: stock.decimals ?? 18,
            purpose: m.kind === "borrow" ? `borrow USDC against it on ${m.venue}` : `deposit it on ${m.venue}`,
            onContinue: () => onAction(m, m.kind === "borrow" ? "borrow" : "supply"),
          })
      : undefined;
  return (
    <li className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] p-2.5 sm:flex-row sm:flex-wrap sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-black uppercase ${KIND_STYLE[m.kind]}`}>{m.rewardsOnly ? "Rewards" : KIND_LABEL[m.kind]}</span>
        <span className="min-w-0">
          <span className="block truncate text-xs font-bold text-[var(--ink)]">
            {m.venue} · {m.kind === "borrow" ? `${m.collateralAsset?.symbol} → USDC` : m.supplyAsset.symbol}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--ink-muted)]">
            <span>{m.sharedDepth ?? `Depth ${usd(marketDepthUsd(m))}`}</span>
            {m.kind === "borrow" && <span>Available {usd(m.liquidityUsd)}</span>}
            {small && m.kind === "borrow" && (
              <span className="inline-flex items-center gap-0.5 text-amber-600 dark:text-amber-400">
                <AlertTriangle size={10} /> small market
              </span>
            )}
            {m.kind !== "borrow" && (small || unreliable || isSmallPoolUsd(marketDepthUsd(m))) && <SmallPoolBadge />}
          </span>
        </span>
      </div>
      <div className="flex items-center gap-3">
        <div className="text-right">
          {m.kind === "borrow" ? (
            <>
              <p className="font-mono text-sm font-black text-violet-600 dark:text-violet-400">{pct(m.borrowApr)}</p>
              <p className="text-[11px] text-[var(--ink-muted)]">borrow{m.maxLtv ? ` up to ${m.maxLtv}% of value` : ""}</p>
            </>
          ) : (
            <>
              <p className="font-mono text-sm font-black text-emerald-600 dark:text-emerald-400">{pct(m.supplyApy)}</p>
              <p className="text-[11px] text-[var(--ink-muted)]">APY</p>
              {m.average && <p className="text-[11px] text-[var(--ink-muted)]">{averageLabel(m.average)}</p>}
            </>
          )}
        </div>
        {getStock && m.canSupply !== false && (
          <button
            type="button"
            onClick={getStock}
            title={`Buy ${stock.symbol} with USDC or ETH, right here`}
            className="cursor-pointer rounded-lg border border-[var(--brand)]/60 px-2.5 py-1.5 text-[11px] font-black text-[var(--brand-text)] transition hover:bg-[var(--brand-soft)]"
          >
            Get {stock.symbol}
          </button>
        )}
        {m.kind !== "lp" && m.canSupply !== false && (
          <button
            type="button"
            onClick={() => onAction(m, m.kind === "borrow" ? "borrow" : "supply")}
            className="cursor-pointer rounded-lg bg-[var(--brand)] px-3 py-1.5 text-[11px] font-black text-white transition hover:opacity-90"
          >
            {m.kind === "borrow" ? "Borrow" : "Deposit"}
          </button>
        )}
        {smartLp && (
          <button
            type="button"
            onClick={() => openVault(smartLp)}
            title={
              lpViaVault
                ? `Aerodrome pools need both tokens and active range management. The ${stock.symbol}-USDC vault does both for you, in-app.`
                : "Pay with USDC, the stock or ETH. We swap the missing part and deposit."
            }
            className="cursor-pointer rounded-lg bg-[var(--brand)] px-3 py-1.5 text-[11px] font-black text-white transition hover:opacity-90"
          >
            {lpViaVault ? "Deposit via vault" : "Deposit"}
          </button>
        )}
        <a
          href={m.sourceLink}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--ink-muted)] transition hover:border-[var(--brand)]/50 hover:text-[var(--ink)]"
        >
          {m.externalOnly || (m.kind === "lp" && !smartLp) ? `Open on ${m.venue}` : "Details"} <ExternalLink size={11} />
        </a>
      </div>
      {m.note && <p className="text-[11px] text-[var(--ink-muted)] sm:order-last sm:basis-full">{m.note}</p>}
      {lpViaVault && (
        <p className="text-[11px] text-[var(--ink-dim)] sm:hidden">
          Deposits through the managed {stock.symbol}-USDC vault, which keeps the position in range for you.
        </p>
      )}
    </li>
  );
}

// ─────────────────────────── compare ───────────────────────────

function ComparePanel({ groups, onClose }: { groups: StockMarketGroup[]; onClose: () => void }) {
  const rows: Array<{ label: string; get: (g: StockMarketGroup) => number | null; fmt: (n: number | null) => string; better: "high" | "low" }> = [
    { label: "Best yield", get: (g) => g.bestEarn?.supplyApy ?? null, fmt: pct, better: "high" },
    { label: "Cheapest borrow", get: (g) => g.bestBorrow?.borrowApr ?? null, fmt: pct, better: "low" },
    { label: "Max LTV", get: (g) => (g.maxLtv ? g.maxLtv : null), fmt: (n) => (n == null ? "—" : `${n.toFixed(0)}%`), better: "high" },
    { label: "Total depth", get: (g) => g.totalDepthUsd, fmt: (n) => (n == null ? "—" : usd(n)), better: "high" },
    { label: "Markets", get: (g) => g.markets.length, fmt: (n) => (n == null ? "—" : String(n)), better: "high" },
    { label: "Protocols", get: (g) => g.venues.length, fmt: (n) => (n == null ? "—" : String(n)), better: "high" },
  ];
  return (
    <>
      <motion.div className="fixed inset-0 z-[80] bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Compare stocks"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 24 }}
        className="fixed inset-x-3 top-[10vh] z-[81] mx-auto max-h-[80vh] max-w-3xl overflow-y-auto rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 shadow-2xl sm:p-6"
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-black text-[var(--ink)]">
            <Scale size={18} className="text-[var(--brand-text)]" /> Compare stocks
          </h3>
          <button type="button" onClick={onClose} aria-label="Close" className="cursor-pointer rounded-full p-1.5 text-[var(--ink-muted)] hover:bg-[var(--surface-2)]">
            <X size={16} />
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <thead>
              <tr>
                <th className="py-2 text-left text-[11px] font-bold uppercase text-[var(--ink-muted)]" />
                {groups.map((g) => (
                  <th key={g.symbol} className="py-2 text-center">
                    <span className="flex flex-col items-center gap-1">
                      <TokenLogo src={g.logo} address={g.address} symbol={g.symbol} size={30} />
                      <span className="text-xs font-black text-[var(--ink)]">{g.symbol}</span>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {rows.map((r) => {
                const vals = groups.map(r.get);
                const nums = vals.filter((v): v is number => v != null);
                const best = nums.length ? (r.better === "high" ? Math.max(...nums) : Math.min(...nums)) : null;
                return (
                  <tr key={r.label}>
                    <td className="py-2.5 text-xs font-semibold text-[var(--ink-muted)]">{r.label}</td>
                    {vals.map((v, i) => (
                      <td key={i} className="py-2.5 text-center">
                        <span
                          className={`rounded-lg px-2 py-0.5 font-mono text-sm font-black ${
                            v != null && v === best && nums.length > 1 ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "text-[var(--ink)]"
                          }`}
                        >
                          {r.fmt(v)}
                        </span>
                      </td>
                    ))}
                  </tr>
                );
              })}
              <tr>
                <td className="py-2.5 text-xs font-semibold text-[var(--ink-muted)]">Where</td>
                {groups.map((g) => (
                  <td key={g.symbol} className="py-2.5 text-center text-[11px] text-[var(--ink-muted)]">
                    {g.venues.join(" · ")}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[11px] text-[var(--ink-dim)]">Green marks the best value in each row. Rates are live and change over time.</p>
      </motion.div>
    </>
  );
}

// ─────────────────────────── verification ───────────────────────────

function VerificationNote() {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full cursor-pointer items-center justify-between gap-2 text-left">
        <span className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
          <ShieldCheck size={16} className="text-emerald-600 dark:text-emerald-400" /> Only verified markets, checked by contract address
        </span>
        <ChevronDown size={16} className={`text-[var(--ink-dim)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <ul className="mt-2.5 space-y-1.5 text-xs text-[var(--ink-muted)]">
          <li>• <b className="text-[var(--ink)]">The stock</b> must be on Base&apos;s official registry (base.org/stocks), matched by its contract address, never by name.</li>
          <li>• <b className="text-[var(--ink)]">Morpho</b> borrow markets must be listed by Morpho with no warnings (unlisted markets and unusable oracles are hidden).</li>
          <li>• <b className="text-[var(--ink)]">Beefy</b> vaults (including Aave v4 lending vaults) must be active and hold the official stock contract, per Beefy&apos;s own token list.</li>
          <li>• <b className="text-[var(--ink)]">Aerodrome</b> pools must contain the official stock contract, per DefiLlama&apos;s pool data.</li>
          <li>• <b className="text-[var(--ink)]">Superform, IPOR and Makina</b> strategy vaults take the official stock contract; rates come from their own feeds, DefiLlama and Merkl. They open on the venue&apos;s own site.</li>
          <li>• <b className="text-[var(--ink)]">Uniswap, PancakeSwap, Pendle and Zyfai</b> are listed from DefiLlama, Pendle and Merkl data, and also open on their own sites.</li>
          <li>• Tokens that share a ticker (e.g. VVV, CAKE, COMP) or wrapped look-alikes are excluded. Liquidity pools open on the protocol&apos;s own site.</li>
        </ul>
      )}
    </div>
  );
}
