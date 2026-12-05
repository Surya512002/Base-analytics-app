import { describe, expect, it } from "vitest";
import { rewardsUsd, waitingRewards } from "@/lib/lending/merkl-rewards";

const row = (amount: string, claimed: string, pending: string, price?: number) => ({ amount, claimed, pending, token: { symbol: "USDC", decimals: 6, price } });

describe("waitingRewards", () => {
  it("takes what was already claimed off the total and drops empty rows", () => {
    const list = waitingRewards([{ rewards: [row("37473723", "32217513", "170972", 1), row("5", "5", "0", 1)] }]);
    expect(list).toHaveLength(1);
    expect(list[0]!.claimable).toBeCloseTo(5.25621);
    expect(rewardsUsd(list, "pending")).toBeCloseTo(0.170972);
  });
  it("gives no dollar total without a price, and never reads a broken reply as nothing", () => {
    expect(rewardsUsd(waitingRewards([{ rewards: [row("1000000", "0", "0")] }]), "claimable")).toBeNull();
    expect(() => waitingRewards({ error: "x" })).toThrow();
    expect(waitingRewards([])).toEqual([]);
  });
});
