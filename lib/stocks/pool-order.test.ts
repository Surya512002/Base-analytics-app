import { describe, expect, it } from "vitest";
import { orderByLiquidity, poolStatus } from "./pool-order";

const list = ["AAA", "BBB", "CCC", "DDD"].map((symbol) => ({ symbol: `${symbol}c`, underlyingTicker: symbol, address: `0x${symbol}` }));
const usd: Record<string, number> = { "0xbbb": 500, "0xddd": 2_000_000 };
const depth = (a: string) => usd[a] ?? 0;

describe("stock pool order", () => {
  it("puts the deepest pool first and stocks without a pool last, keeping their order", () => {
    expect(orderByLiquidity(list, depth).map((t) => t.underlyingTicker)).toEqual(["DDD", "BBB", "AAA", "CCC"]);
  });

  it("keeps an exact search match on top", () => {
    expect(orderByLiquidity(list, depth, " ccc ")[0]!.underlyingTicker).toBe("CCC");
    expect(orderByLiquidity(list, depth, "cccc")[0]!.underlyingTicker).toBe("CCC");
  });

  it("labels a pool by its depth", () => {
    expect([poolStatus(12_570), poolStatus(2_870), poolStatus(0)]).toEqual(["tradable", "low_liquidity", "no_pool"]);
  });
});
