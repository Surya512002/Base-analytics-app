"use client";

import BuySell from "@/components/markets/BuySell";
import React, { useState, useMemo } from "react";
import {
  Search,
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  Star,
  Info,
} from "lucide-react";
import type { StockMarketItem } from "@/lib/markets/types";
import { useSellBack } from "@/hooks/useSellBack";
import { THIN_BADGE, sellBackLabel, thinLevel } from "@/lib/stocks/sell-back";
import TokenLogo from "@/components/ui/TokenLogo";
import { knownCategories } from "@/lib/stocks/tokenized-stocks-registry";
import { STOCK_SORT_LABEL, sortStocks, volume24h, type StockSort } from "@/lib/markets/stock-sort";

interface StockMarketsTableProps {
  stocks: StockMarketItem[];
  loading?: boolean;
  onSelectStock?: (stock: StockMarketItem) => void;
  watchlist?: string[];
  onToggleWatchlist?: (address: string) => void;
  className?: string;
}

/** Rows shown before "Show all", so a phone page isn't a mile long. */
const FIRST_ROWS = 8;

function formatUsdDisplay(val: number | null | undefined): string {
  if (val == null || isNaN(val) || val <= 0) return "—";
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function StockMarketsTable({
  stocks,
  loading = false,
  onSelectStock,
  watchlist = [],
  onToggleWatchlist,
  className = "",
}: StockMarketsTableProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [sortCol, setSortCol] = useState<StockSort>("liquidity");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [showAll, setShowAll] = useState(false);

  const losses = useSellBack(stocks.map((s) => s.address));
  const lossOf = (address: string): number | undefined => losses[address.toLowerCase()];

  const categories = useMemo(() => {
    return ["all", ...knownCategories(stocks.map((s) => s.category.toLowerCase()))];
  }, [stocks]);

  // For sell-back cost lower is better, so it starts ascending; the rest start with the largest.
  const sortBy = (col: StockSort) => {
    setSortCol(col);
    setSortDir(col === "impact" ? "asc" : "desc");
  };
  const handleSort = (col: StockSort) => {
    if (sortCol === col) setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    else sortBy(col);
  };

  const sortHeader = (col: StockSort, label: string, info?: string) => (
    <th aria-sort={sortCol === col ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="py-3 px-2 text-right">
      <button type="button" onClick={() => handleSort(col)} title={info} className="inline-flex cursor-pointer items-center justify-end gap-1 uppercase hover:text-[var(--ink)]">
        <span>{label}</span>
        {info && <Info size={11} aria-hidden />}
        {sortCol === col ? (sortDir === "asc" ? <ChevronUp size={12} /> : <ChevronDown size={12} />) : <ArrowUpDown size={11} className="opacity-40" />}
      </button>
    </th>
  );

  const filteredStocks = useMemo(() => {
    let list = [...stocks];

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (s) =>
          s.symbol.toLowerCase().includes(q) ||
          s.underlyingTicker.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          s.address.toLowerCase() === q
      );
    }

    if (selectedCategory !== "all") {
      list = list.filter((s) => s.category.toLowerCase() === selectedCategory);
    }

    return sortStocks(list, sortCol, sortDir, (address) => losses[address.toLowerCase()]);
  }, [stocks, searchQuery, selectedCategory, sortCol, sortDir, losses]);

  const shownStocks = showAll || searchQuery.trim() ? filteredStocks : filteredStocks.slice(0, FIRST_ROWS);

  return (
    <div
      data-testid="stock-markets-table"
      className={`rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5 sm:p-6 space-y-4 shadow-xs ${className}`}
    >
      {/* Table Header: Search & Category Filter Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-2 border-b border-[var(--border-subtle)]">
        <div>
          <h3 className="text-lg font-black text-[var(--ink)] tracking-tight">
            All Tokenized Stocks
          </h3>
          <p className="text-xs text-[var(--ink-muted)]">
            24/7 liquid U.S. equities on Base backed by shares in regulated custody
          </p>
        </div>

        {/* Search Bar & Category Chips */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--ink-muted)]"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ticker, name, or 0x..."
              className="w-full sm:w-64 pl-8 pr-3 py-1.5 text-xs rounded-xl bg-[var(--surface-2)] border border-[var(--border-subtle)] text-[var(--ink)] placeholder-[var(--ink-muted)] focus:outline-none focus:border-[var(--brand)] transition"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
            {categories.length > 1 && categories.slice(0, 5).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`text-xs capitalize px-2.5 py-1.5 rounded-xl transition font-medium whitespace-nowrap ${
                  selectedCategory === cat
                    ? "bg-[var(--select)] text-[var(--on-select)] shadow-xs"
                    : "bg-[var(--surface-2)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* DESKTOP VIEW: Sortable Responsive Table */}
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-[11px] font-bold text-[var(--ink-muted)] uppercase tracking-wider">
              <th className="py-3 px-3 w-8"></th>
              <th className="py-3 px-3">Stock</th>
              {sortHeader("price", "Price")}
              {sortHeader("change", "24h")}
              {sortHeader("volume", "24h volume", "Traded in the last 24 hours across the stock's pools on Base.")}
              {sortHeader("liquidity", "Liquidity", "Estimated depth of the stock's main pools on Base.")}
              {sortHeader("impact", "$20 sell-back", "What you lose buying $20 and selling it straight back, app fee included, from live pools.")}
              {sortHeader("collateral", "Collateral", "Total value supplied as collateral in lending markets.")}
              <th className="py-3 px-3 text-right w-24">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
            {shownStocks.map((stock) => {
              const isWatched = watchlist.includes(stock.address.toLowerCase());

              return (
                <tr
                  key={stock.address}
                  onClick={() => onSelectStock?.(stock)}
                  className="group hover:bg-[var(--surface-2)]/60 cursor-pointer transition"
                >
                  {/* Watchlist Star */}
                  <td
                    className="py-3.5 px-3"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleWatchlist?.(stock.address);
                    }}
                  >
                    <button
                      type="button"
                      className="p-1 rounded-md text-[var(--ink-muted)] hover:text-amber-500 transition"
                      aria-label="Toggle watchlist"
                    >
                      <Star
                        size={14}
                        className={isWatched ? "fill-amber-400 text-amber-500" : ""}
                      />
                    </button>
                  </td>

                  {/* Stock Info */}
                  <td className="py-3.5 px-3">
                    <div className="flex items-center gap-2.5">
                      <TokenLogo address={stock.address} symbol={stock.symbol} size={32} />
                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-[var(--ink)]">{stock.symbol}</span>
                          <span className="text-[11px] text-[var(--ink-muted)] uppercase tracking-wider">
                            {stock.underlyingTicker}
                          </span>
                        </div>
                        <span className="text-[11px] text-[var(--ink-muted)] truncate max-w-[180px]">
                          {stock.name}
                        </span>
                      </div>
                    </div>
                  </td>

                  <td className="py-3.5 px-2 text-right">
                    <span className="font-bold text-[var(--ink)] tabular-nums">${stock.price.toFixed(2)}</span>
                  </td>
                  <td className="py-3.5 px-2 text-right">
                    <span className={`font-bold tabular-nums ${stock.change24h >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                      {stock.change24h >= 0 ? "+" : ""}
                      {stock.change24h.toFixed(2)}%
                    </span>
                  </td>
                  <td className="py-3.5 px-2 text-right">
                    <span className="font-semibold text-[var(--ink)] tabular-nums">{formatUsdDisplay(volume24h(stock))}</span>
                  </td>

                  {/* Trading Liquidity */}
                  <td className="py-3.5 px-3 text-right">
                    <span className="font-semibold text-[var(--ink)] tabular-nums">
                      {formatUsdDisplay(stock.tradingLiquidity)}
                    </span>
                  </td>

                  {/* Cost of buying $20 and selling it straight back */}
                  <td className="py-3.5 px-3 text-right">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-lg text-[11px] font-bold border tabular-nums ${THIN_BADGE[thinLevel(lossOf(stock.address))]}`}
                    >
                      {sellBackLabel(lossOf(stock.address))}
                    </span>
                  </td>

                  {/* Used as Collateral */}
                  <td className="py-3.5 px-3 text-right">
                    <span className="font-semibold text-[var(--ink)] tabular-nums">
                      {formatUsdDisplay(stock.usedAsCollateral)}
                    </span>
                  </td>

                  {/* Quick Action: Swap */}
                  <td className="py-3.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <BuySell address={stock.address} symbol={stock.symbol} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Phone: one compact card per stock, sorted from the menu above it */}
      <div className="md:hidden space-y-2">
        <div className="flex items-center gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-xs text-[var(--ink-muted)]">
            Sort by
            <select value={sortCol} onChange={(e) => sortBy(e.target.value as StockSort)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 text-sm font-bold text-[var(--ink)]">
              {Object.entries(STOCK_SORT_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => handleSort(sortCol)} aria-label={sortDir === "asc" ? "Smallest first. Show largest first" : "Largest first. Show smallest first"} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] text-[var(--ink)]">
            {sortDir === "asc" ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
        </div>

        {shownStocks.map((stock) => {
          const isWatched = watchlist.includes(stock.address.toLowerCase());

          return (
            <div key={stock.address} onClick={() => onSelectStock?.(stock)} className="cursor-pointer space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)]/60 p-3">
              <div className="flex items-center gap-2">
                <TokenLogo address={stock.address} symbol={stock.symbol} size={32} />
                <div className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-[var(--ink)]">{stock.symbol}</span>
                  <span className="block truncate text-[11px] text-[var(--ink-muted)]">{stock.name}</span>
                </div>
                <div className="text-right tabular-nums">
                  <span className="block text-sm font-black text-[var(--ink)]">${stock.price.toFixed(2)}</span>
                  <span className={`block text-[11px] font-bold ${stock.change24h >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                    {stock.change24h >= 0 ? "+" : ""}
                    {stock.change24h.toFixed(2)}%
                  </span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleWatchlist?.(stock.address);
                  }}
                  className="flex h-11 w-9 shrink-0 items-center justify-center text-[var(--ink-muted)]"
                  aria-label="Toggle watchlist"
                >
                  <Star size={16} className={isWatched ? "fill-amber-400 text-amber-500" : ""} />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--ink-muted)] tabular-nums">
                <span>Vol <strong className="text-[var(--ink)]">{formatUsdDisplay(volume24h(stock))}</strong></span>
                <span>Liq <strong className="text-[var(--ink)]">{formatUsdDisplay(stock.tradingLiquidity)}</strong></span>
                <span className={`rounded border px-1.5 font-bold ${THIN_BADGE[thinLevel(lossOf(stock.address))]}`}>$20 sell-back {sellBackLabel(lossOf(stock.address))}</span>
                {sortCol === "collateral" && <span>Collateral <strong className="text-[var(--ink)]">{formatUsdDisplay(stock.usedAsCollateral)}</strong></span>}
              </div>
              <div className="flex" onClick={(e) => e.stopPropagation()}>
                <BuySell address={stock.address} symbol={stock.symbol} large />
              </div>
            </div>
          );
        })}
      </div>

      {shownStocks.length < filteredStocks.length && (
        <button type="button" onClick={() => setShowAll(true)} className="mx-auto flex min-h-11 cursor-pointer items-center rounded-xl border border-[var(--border-subtle)] px-5 text-sm font-bold text-[var(--brand-text)] hover:border-[var(--brand)]">
          Show all {filteredStocks.length} stocks
        </button>
      )}

      {filteredStocks.length === 0 && !loading && (
        <div className="py-12 text-center text-xs text-[var(--ink-muted)]">
          No tokenized stocks match &quot;{searchQuery}&quot;. Try another symbol or category.
        </div>
      )}

      {/* Official Base Markets Disclaimer */}
      <div className="pt-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--ink-muted)] leading-relaxed">
        <p>
          <strong className="text-[var(--ink)] font-semibold">Information only, not investment advice.</strong>{" "}
          Base Markets provides transparency on tokenized equities, pool depths, and on-chain collateral on Base.
          Reported liquidity does not guarantee that a trade can be completed at a particular price or size.
        </p>
      </div>
    </div>
  );
}
