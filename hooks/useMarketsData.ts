"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import type { StockMarketItem } from "@/lib/markets/types";

interface UseStockMarketsOptions {
  category?: string;
  sortBy?: "liquidity" | "price" | "change" | "impact" | "collateral";
  sortDir?: "asc" | "desc";
  query?: string;
}

interface UseStockMarketsResult {
  stocks: StockMarketItem[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useStockMarkets(options: UseStockMarketsOptions = {}): UseStockMarketsResult {
  const [stocks, setStocks] = useState<StockMarketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const { category, sortBy, sortDir, query } = options;

  const fetchStocks = useCallback(async (isRefresh = false) => {
    try {
      if (!isRefresh) setLoading(true);
      const params = new URLSearchParams();
      if (category && category !== "all") params.set("category", category);
      if (sortBy) params.set("sort", sortBy);
      if (sortDir) params.set("dir", sortDir);
      if (query) params.set("query", query);
      if (isRefresh) params.set("refresh", "true");

      const res = await fetch(`/api/markets/stocks?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.ok && Array.isArray(json.data)) {
        if (mountedRef.current) {
          setStocks(json.data);
          setError(null);
        }
      } else {
        throw new Error(json.error || "Failed to load stocks");
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "Error fetching stocks");
      }
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [category, sortBy, sortDir, query]);

  useEffect(() => {
    mountedRef.current = true;
    void fetchStocks(false);

    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void fetchStocks(true);
      }
    }, 60_000);

    return () => {
      mountedRef.current = false;
      clearInterval(timer);
    };
  }, [fetchStocks]);

  return {
    stocks,
    loading,
    error,
    refresh: () => fetchStocks(true),
  };
}
