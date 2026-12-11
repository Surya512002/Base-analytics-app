import { describe, expect, it } from "vitest";
import { compactMoney, healthLabel, liquidationPrice } from "@/components/home/HomeTerminal";
import { gweiText } from "@/components/shell/NetworkPill";

describe("Home terminal figures", () => {
  it("finds the price where one stock takes the account to health 1.0", () => {
    // $1,000 of stock at $100, 80% weight, $400 debt: health 2.0, liquidated at $50 (500 × 0.8 = 400).
    expect(liquidationPrice({ price: 100, usd: 1000, factorPct: 80, health: 2, debt: 400 })).toBeCloseTo(50);
    expect(liquidationPrice({ price: 100, usd: 1000, factorPct: 80, health: null, debt: 0 })).toBeNull();
    // Other collateral alone keeps the account safe: this stock can go to zero.
    expect(liquidationPrice({ price: 100, usd: 100, factorPct: 80, health: 5, debt: 400 })).toBeNull();
  });

  it("labels health and money plainly", () => {
    expect(healthLabel(2.45)).toEqual({ text: "2.45 Safe", tone: "safe" });
    expect(healthLabel(1.2)?.tone).toBe("watch");
    expect(healthLabel(1.05)?.tone).toBe("risk");
    expect(healthLabel(null)).toBeNull();
    expect(compactMoney(110_560_000)).toBe("$110.56M");
    expect(gweiText(6_000_000n)).toBe("0.0060");
    expect(gweiText(11_000_000_000n)).toBe("11.0");
  });
});
