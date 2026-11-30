import { describe, expect, it } from "vitest";
import { buildEarnPools, rateRange } from "@/lib/lending/earn-pools";

const history = (...v: number[]) => v.map((x, i) => ({ t: i, v: x }));
const week = history(0.05, 0.1, 0.2, 0.4, 0.07, 0.06, 0.19);
const ids = { NVDAc: { vaultId: "nvda" }, AAPLc: { vaultId: "aapl" }, GOOGLc: { vaultId: "googl" }, MSFTc: { vaultId: "msft" } };

describe("earn pools", () => {
  it("shows the real low and high, and nothing for a thin or broken history", () => {
    expect(rateRange(week)).toEqual({ low: 5, high: 40, readings: 7 });
    expect(rateRange(week.slice(0, 6))).toBeNull();
    expect(rateRange({ error: "no" })).toBeNull();
    expect(rateRange(history(Number.NaN, -1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1))).toBeNull();
    // A glitch seen in Beefy's data: one absurd reading discredits the whole series.
    expect(rateRange([...week, { t: 99, v: 1.3e36 }])).toBeNull();
  });

  it("offers only reviewed pools with at least $10k, a rate and a readable range", async () => {
    const pools = await buildEarnPools(
      { NVDAc: { apy: 71, tvl: 120_000 }, AAPLc: { apy: 4, tvl: 9_999 }, GOOGLc: { apy: 19, tvl: 50_000 }, MSFTc: { apy: 0, tvl: 50_000 }, FAKEc: { apy: 900, tvl: 1_000_000 } },
      ids,
      async (id) => {
        if (id === "googl") throw new Error("down");
        return week;
      }
    );
    // Today's rate is inside the range it is shown with.
    expect(pools).toEqual([{ symbol: "NVDAc", apy: 71, tvlUsd: 120_000, readings: 7, low: 5, high: 71 }]);
  });
});
