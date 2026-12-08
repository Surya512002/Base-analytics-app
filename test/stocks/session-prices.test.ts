import { describe, expect, it } from "vitest";
import { parseYahooChart, yahooSymbol } from "@/lib/stocks/session-prices";
import { marketPriceLines } from "@/components/stocks/MarketPriceLegend";

// Monday 2026-12-07, New York (UTC-5): regular 14:30-21:00 UTC.
const MON_CLOSE = Date.UTC(2026, 11, 7, 21, 0) / 1000;
const TUE_REG_START = Date.UTC(2026, 11, 8, 14, 30) / 1000;
const TUE_REG_END = Date.UTC(2026, 11, 8, 21, 0) / 1000;

const chart = (times: number[], closes: Array<number | null>) => ({
  chart: {
    result: [
      {
        meta: { regularMarketPrice: 130.87, regularMarketTime: MON_CLOSE, previousClose: 138.81, gmtoffset: -18000, currentTradingPeriod: { regular: { start: TUE_REG_START, end: TUE_REG_END } } },
        timestamp: times,
        indicators: { quote: [{ close: closes }] },
      },
    ],
  },
});

describe("stock session prices", () => {
  it("reads the last close and the after-hours trade the evening after", () => {
    const afterHours = Date.UTC(2026, 11, 8, 0, 55) / 1000; // 19:55 ET Monday
    const p = parseYahooChart(chart([afterHours - 300, afterHours], [130.5, 130.32]), afterHours + 600)!;
    expect(p.regular).toEqual({ price: 130.87, at: MON_CLOSE });
    expect(p.regularOpen).toBe(false);
    expect(p.previousClose).toBe(138.81);
    expect(p.extended).toEqual({ session: "after", price: 130.32, at: afterHours });
  });

  it("reads a pre-market trade, and skips empty candles", () => {
    const pre = Date.UTC(2026, 11, 8, 12, 0) / 1000; // 07:00 ET Tuesday
    const p = parseYahooChart(chart([pre, pre + 300], [133.1, null]), pre + 400)!;
    expect(p.extended).toEqual({ session: "pre", price: 133.1, at: pre });
  });

  it("drops an extended price from an earlier day and during regular hours", () => {
    const afterHours = Date.UTC(2026, 11, 8, 0, 55) / 1000;
    expect(parseYahooChart(chart([afterHours], [130.32]), afterHours + 20 * 3600)!.extended).toBeNull();
    const p = parseYahooChart(chart([afterHours], [130.32]), TUE_REG_START + 60)!;
    expect(p.regularOpen).toBe(true);
    expect(p.extended).toBeNull();
  });

  it("returns null for an empty or broken answer", () => {
    expect(parseYahooChart({})).toBeNull();
    expect(parseYahooChart({ chart: { result: [{ meta: { regularMarketPrice: 0 } }] } })).toBeNull();
  });

  it("writes share classes the way Yahoo does", () => {
    expect(yahooSymbol("brk.b")).toBe("BRK-B");
  });

  it("labels the chart lines for each market state", () => {
    const closed = { regular: { price: 130.87, at: MON_CLOSE }, regularOpen: false, previousClose: 138.81, extended: { session: "pre" as const, price: 133.1, at: MON_CLOSE + 50_000 } };
    expect(marketPriceLines(closed, undefined).map((l) => l.label)).toEqual(["Last close 130.87", "Pre-market 133.10"]);
    const open = { ...closed, regularOpen: true, extended: null };
    expect(marketPriceLines(open, undefined).map((l) => l.label)).toEqual(["Stock market now 130.87", "Previous close 138.81"]);
    const now = Math.floor(Date.now() / 1000);
    expect(marketPriceLines(null, { price: 131, updatedAt: now }).map((l) => l.label)).toEqual(["Stock market 131.00"]);
    expect(marketPriceLines(null, undefined)).toEqual([]);
  });
});
