import { describe, expect, it } from "vitest";
import { orderRadar } from "@/lib/trade/order-radar";

const base = { kind: "LIMIT_BUY" as const, trigger: 54_680, price: 51_931, updatedAt: 1_000, maxStalenessSeconds: 3_600, marketEnabled: true, nowSec: 1_060 };

describe("order radar", () => {
  it("says a limit buy is ready once the price is at or below it", () => {
    expect(orderRadar(base)).toMatchObject({ state: "ready", closeness: 100 });
    expect(orderRadar({ ...base, price: 54_680 }).state).toBe("ready");
  });

  it("says which way the price still has to move", () => {
    expect(orderRadar({ ...base, price: 57_000 })).toMatchObject({ state: "waiting", reason: "Waiting: the price needs to fall 4.07% more." });
    expect(orderRadar({ ...base, kind: "LIMIT_SELL", price: 52_000 })).toMatchObject({ state: "waiting", reason: "Waiting: the price needs to rise 5.15% more." });
    expect(orderRadar({ ...base, kind: "STOP_LOSS", price: 51_000 }).state).toBe("ready");
  });

  it("never calls an order ready on a missing, old or paused price", () => {
    expect(orderRadar({ ...base, price: null })).toMatchObject({ state: "unknown", closeness: null });
    expect(orderRadar({ ...base, nowSec: 10_000 }).state).toBe("stale");
    expect(orderRadar({ ...base, updatedAt: 0 }).state).toBe("stale");
    expect(orderRadar({ ...base, marketEnabled: false }).state).toBe("paused");
  });
});
