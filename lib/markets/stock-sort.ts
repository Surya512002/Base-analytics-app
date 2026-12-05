import type { StockMarketItem } from "@/lib/markets/types";

export type StockSort = "price" | "change" | "volume" | "liquidity" | "impact" | "collateral";

export const STOCK_SORT_LABEL: Record<StockSort, string> = {
  volume: "24h volume",
  change: "24h change",
  liquidity: "Liquidity",
  impact: "Sell-back cost",
  price: "Price",
  collateral: "Collateral",
};

/** 24h trading volume across the venues that reported it; undefined when none did. */
export function volume24h(stock: Pick<StockMarketItem, "appVolumes">): number | undefined {
  const parts = Object.values(stock.appVolumes);
  return parts.length ? parts.reduce((sum, v) => sum + v, 0) : undefined;
}

/** Sorted copy. A stock with no reading for the column stays at the bottom in either direction. */
export function sortStocks(stocks: readonly StockMarketItem[], by: StockSort, dir: "asc" | "desc", lossOf: (address: string) => number | undefined): StockMarketItem[] {
  const value = (s: StockMarketItem): number | undefined => {
    if (by === "volume") return volume24h(s);
    if (by === "impact") return lossOf(s.address);
    if (by === "change") return s.change24h;
    if (by === "price") return s.price > 0 ? s.price : undefined;
    if (by === "liquidity") return s.tradingLiquidity > 0 ? s.tradingLiquidity : undefined;
    return s.usedAsCollateral ?? undefined;
  };
  return [...stocks].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    return dir === "asc" ? x - y : y - x;
  });
}
