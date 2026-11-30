import { describe, expect, it } from "vitest";
import { coveringRiskPremium, withRiskPremium } from "@/lib/lending/aave-v4/math";
import { planRebalance, withLocked, type HeldStock, type MarketStock } from "@/lib/stocks/portfolio-math";

const addr = "0x1111111111111111111111111111111111111111" as const;
const wallet = (symbol: string, balance: number, price: number): HeldStock => ({ symbol, address: addr, balance, price, valueUsd: balance * price, decimals: 8 });
const market = (symbol: string, walletTokens: number, lockedTokens: number): MarketStock => ({ symbol, address: addr, decimals: 8, walletTokens, lockedTokens, priceUsd: 10 });

describe("withLocked", () => {
  it("counts locked stocks as held, once, with only the wallet part free", () => {
    // The wallet service still shows AAPLc although it has just been locked.
    const held = withLocked([wallet("AAPLc", 10, 10), wallet("SNDKc", 2, 50)], [market("AAPLc", 0, 10), market("NVDAc", 3, 1), market("METAc", 0, 0)]);
    expect(held.map((h) => [h.symbol, h.valueUsd, h.walletUsd, h.lockedTokens])).toEqual([
      ["SNDKc", 100, 100, 0],
      ["AAPLc", 100, 0, 10],
      ["NVDAc", 40, 30, 1],
    ]);
  });
});

describe("rebalancing with locked stocks", () => {
  const targets = { A: 50, B: 50 };
  const held = [{ symbol: "A", valueUsd: 100 }, { symbol: "B", valueUsd: 100 }];

  it("does not plan to buy a locked stock again", () => {
    expect(planRebalance(held, targets, { sellableUsd: { A: 0, B: 100 } })).toMatchObject({ balanced: true, buys: [], sells: [] });
  });

  it("sells only what is free and shrinks the buys to match", () => {
    const plan = planRebalance([{ symbol: "A", valueUsd: 150 }, { symbol: "B", valueUsd: 50 }], targets, { sellableUsd: { A: 20, B: 50 } });
    expect(plan.sells).toEqual([{ symbol: "A", usd: 20 }]);
    expect(plan.buys).toEqual([{ symbol: "B", usd: 20 }]);
    expect(plan.lockedOut).toEqual(["A"]);
  });

  it("says a stock is locked when none of the sale is possible", () => {
    const plan = planRebalance([{ symbol: "A", valueUsd: 150 }, { symbol: "B", valueUsd: 50 }], targets, { sellableUsd: { A: 0, B: 50 } });
    expect(plan).toMatchObject({ balanced: true, sells: [], buys: [], lockedOut: ["A"] });
  });
});

describe("Aave risk premium", () => {
  const safe = { usd: 100, collateralFactor: 70, on: true, riskPremium: 0 };
  const risky = { usd: 100, collateralFactor: 55, on: true, riskPremium: 10 };

  it("charges only for the part of the loan that rests on the riskier stock", () => {
    expect(coveringRiskPremium([risky, safe], 80)).toBe(0);
    expect(coveringRiskPremium([risky, safe], 125)).toBeCloseTo(2, 8); // 100 safe + 25 at 10%
    expect(coveringRiskPremium([risky], 40)).toBe(10);
    expect(coveringRiskPremium([{ ...safe, on: false }, risky], 40)).toBe(10);
    expect(coveringRiskPremium([safe], 0)).toBe(0);
  });

  it("is a share of the base rate, not added points", () => {
    expect(withRiskPremium(3.5, 10)).toBeCloseTo(3.85, 8);
  });
});
