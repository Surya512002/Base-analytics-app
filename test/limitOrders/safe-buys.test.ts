import { describe, expect, it } from "vitest";
import { easternTime, marketState, stockMarketWait } from "@/limit-orders/shared/marketCalendar";
import { validateRules } from "@/limit-orders/shared/planRules";
import { nextBuyAt, planInterval, timingRules, type BuyDay, type BuyTime } from "@/src/lib/limitOrders/buyTiming";

const NVDA = "0xb20000000000000000000078ee7ce2fe4908108c";
const WETH = "0x4200000000000000000000000000000000000006";
const at = (iso: string) => new Date(iso);
const state = (iso: string) => marketState(at(iso));

describe("US market sessions", () => {
  it("names each part of an ordinary day (December, UTC-5)", () => {
    expect(state("2026-12-01T09:00:00Z").session).toBe("pre"); // 04:00
    expect(state("2026-12-01T14:29:00Z").session).toBe("pre");
    expect(state("2026-12-01T14:30:00Z").session).toBe("regular"); // 09:30
    expect(state("2026-12-01T21:00:00Z").session).toBe("after"); // 16:00
    expect(state("2026-12-02T01:30:00Z")).toMatchObject({ session: "closed", closed: "night" }); // 20:30
  });

  it("has no night session before December 6, 2026 and one from that Sunday evening", () => {
    expect(state("2026-11-30T02:30:00Z").session).toBe("closed"); // Sun Nov 29, 21:30
    expect(state("2026-12-07T01:59:00Z")).toMatchObject({ session: "closed", closed: "weekend" }); // Sun Dec 6, 20:59
    expect(state("2026-12-07T02:00:00Z").session).toBe("overnight"); // Sun Dec 6, 21:00
    expect(state("2026-12-07T08:00:00Z").session).toBe("overnight"); // Mon 03:00
    expect(state("2026-12-12T02:30:00Z").session).toBe("closed"); // Fri Dec 11, 21:30
    expect(state("2026-12-25T03:00:00Z").session).toBe("closed"); // Christmas Eve night leads into a holiday
  });

  it("makes stock plans wait on the weekend and holiday that the price feed would have allowed", () => {
    // Saturday Nov 28 noon: the last price was Friday 13:35, inside the contract's 25 hours.
    expect(stockMarketWait(8453, NVDA, at("2026-11-28T17:00:00Z"))).toMatch(/weekend/);
    expect(stockMarketWait(8453, NVDA, at("2026-11-26T16:00:00Z"))).toMatch(/holiday/); // Thanksgiving
    expect(stockMarketWait(8453, NVDA, at("2026-11-27T19:00:00Z"))).toMatch(/regular hours/); // 14:00 on an early close
    expect(stockMarketWait(8453, NVDA, at("2026-12-07T08:00:00Z"))).toMatch(/regular hours/); // overnight session
    expect(stockMarketWait(8453, NVDA, at("2026-12-01T15:00:00Z"))).toBeNull();
    expect(stockMarketWait(8453, NVDA, at("2028-01-04T15:00:00Z"))).toMatch(/calendar/);
  });

  it("leaves crypto markets and test networks alone", () => {
    expect(stockMarketWait(8453, WETH, at("2026-11-28T17:00:00Z"))).toBeNull();
    expect(stockMarketWait(84532, NVDA, at("2026-11-28T17:00:00Z"))).toBeNull();
  });
});

/** Runs a plan the way contract and keeper do: due `interval` after the last run, bought at the first allowed moment. */
function runPlan(start: string, time: BuyTime, day: BuyDay, intervalSec: number, buys: number, onChain?: number) {
  const rules = timingRules(time, day, intervalSec);
  const interval = onChain ?? planInterval(intervalSec, rules);
  const out: string[] = [];
  let due = at(start);
  for (let i = 0; i < buys; i++) {
    const bought = new Date(nextBuyAt(due, 8453, NVDA, rules)!.getTime() + 30_000);
    out.push(easternTime(bought).date);
    expect(stockMarketWait(8453, NVDA, bought)).toBeNull();
    due = new Date(bought.getTime() + interval * 1000);
  }
  return out;
}

describe("buy timing", () => {
  it("builds signed rules the keeper accepts, and none when nothing was chosen", () => {
    expect(timingRules("any", "any", 604_800)).toBeNull();
    expect(planInterval(604_800, null)).toBe(604_800);
    const r = timingRules("close", 5, 604_800)!;
    expect(validateRules(r)).toMatchObject({ ok: true });
    expect(r).toMatchObject({ weekdays: [5], window: { startMin: 930, endMin: 960 } });
    expect(timingRules("open", 1, 86_400)!.weekdays).toBeUndefined(); // a daily plan has no day
  });

  it("keeps a Monday-open plan weekly across the March clock change", () => {
    expect(runPlan("2027-03-01T10:00:00Z", "open", 1, 604_800, 4)).toEqual(["2027-03-01", "2027-03-08", "2027-03-15", "2027-03-22"]);
    // The exact weekly interval would skip March 15: after the change it falls due after the window.
    expect(runPlan("2027-03-01T10:00:00Z", "open", 1, 604_800, 4, 604_800)).toContain("2027-03-22");
    expect(runPlan("2027-03-01T10:00:00Z", "open", 1, 604_800, 4, 604_800)).not.toContain("2027-03-15");
  });

  it("buys once per trading day and skips the weekend", () => {
    expect(runPlan("2026-12-03T10:00:00Z", "open", "any", 86_400, 4)).toEqual(["2026-12-03", "2026-12-04", "2026-12-07", "2026-12-08"]);
    expect(runPlan("2026-12-03T10:00:00Z", "close", "any", 86_400, 3)).toEqual(["2026-12-03", "2026-12-04", "2026-12-07"]);
  });

  it("skips a holiday Monday and an early-close Friday rather than buying at the wrong time", () => {
    // Dec 25 is a Friday holiday; Dec 24 closes at 13:00, so a before-the-close buy skips it.
    expect(runPlan("2026-12-18T10:00:00Z", "close", 5, 604_800, 3)).toEqual(["2026-12-18", "2027-01-08", "2027-01-15"].map((d) => d));
    expect(runPlan("2027-01-11T10:00:00Z", "open", 1, 604_800, 3)).toEqual(["2027-01-11", "2027-01-25", "2027-02-01"]);
  });
});
