import { describe, expect, it } from "vitest";
import { sortStocks, volume24h } from "@/lib/markets/stock-sort";
import type { StockMarketItem } from "@/lib/markets/types";

const s = (symbol: string, appVolumes: Record<string, number>, change24h = 0) => ({ symbol, address: symbol, appVolumes, change24h }) as unknown as StockMarketItem;

describe("stock table sorting", () => {
  const stocks = [s("NONE", {}, -4), s("SMALL", { a: 10 }, 2), s("BIG", { a: 50, b: 70 }, 1)];
  const order = (by: "volume" | "change", dir: "asc" | "desc") => sortStocks(stocks, by, dir, () => undefined).map((x) => x.symbol);

  it("adds up venues and keeps unread volume at the bottom both ways", () => {
    expect(volume24h(stocks[2]!)).toBe(120);
    expect(order("volume", "desc")).toEqual(["BIG", "SMALL", "NONE"]);
    expect(order("volume", "asc")).toEqual(["SMALL", "BIG", "NONE"]);
  });

  it("sorts by 24h change", () => {
    expect(order("change", "desc")).toEqual(["SMALL", "BIG", "NONE"]);
  });
});
