import { describe, expect, it } from "vitest";
import { REFERENCE_MAX_AGE_SEC, gapText, referenceGap } from "@/lib/markets/reference-gap";

const now = 1_800_000_000;
const ref = { price: 100, updatedAt: now - 3600 };

describe("reference gap", () => {
  it("measures the price against the stock's own", () => {
    expect(referenceGap(103, ref, now)).toBeCloseTo(3);
    expect(gapText(referenceGap(99, ref, now)!)).toBe("1.0% below");
    expect(gapText(0.01)).toBe("level with");
  });
  it("says nothing without a price, a feed, or a recent update", () => {
    expect(referenceGap(null, ref, now)).toBeNull();
    expect(referenceGap(100, undefined, now)).toBeNull();
    expect(referenceGap(100, { price: 100, updatedAt: now - REFERENCE_MAX_AGE_SEC - 1 }, now)).toBeNull();
  });
});
