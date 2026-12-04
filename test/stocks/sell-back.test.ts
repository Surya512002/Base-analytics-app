import { describe, expect, it } from "vitest";
import { sellBackLabel, sellBackLossPct, thinLevel } from "@/lib/stocks/sell-back";

describe("sell-back check", () => {
  it("measures the loss of buying and selling straight back", () => {
    expect(sellBackLossPct(20, 19.936)).toBeCloseTo(0.32);
    expect(sellBackLossPct(20, 6.8)).toBeCloseTo(66);
    expect(sellBackLossPct(20, 20.01)).toBe(0);
  });

  it("stays unknown rather than guessing", () => {
    expect(sellBackLossPct(null, 5)).toBeNull();
    expect(sellBackLossPct(20, null)).toBeNull();
    expect(sellBackLossPct(0, 5)).toBeNull();
    expect(thinLevel(null)).toBe("unknown");
    expect(sellBackLabel(undefined)).toBe("—");
  });

  it("warns from 3% and asks for acceptance from 10%", () => {
    expect([2.99, 3, 9.99, 10].map(thinLevel)).toEqual(["ok", "thin", "thin", "very-thin"]);
    expect(sellBackLabel(0.32)).toBe("0.3%");
    expect(sellBackLabel(5.79)).toBe("Thin · 5.8%");
    expect(sellBackLabel(65.87)).toBe("Very thin · 66%");
  });
});
