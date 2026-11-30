import { BUY_WINDOWS, evaluateRules, type PlanRules } from "@/limit-orders/shared/planRules";
import { stockMarketWait } from "@/limit-orders/shared/marketCalendar";

export type BuyTime = "any" | keyof typeof BUY_WINDOWS;
/** 1 = Monday, 5 = Friday. */
export type BuyDay = "any" | 1 | 5;

export const BUY_TIMES: ReadonlyArray<{ id: BuyTime; label: string; note: string }> = [
  { id: "any", label: "Any open hour", note: "9:30 AM to 4:00 PM New York" },
  { id: "open", label: "After the open", note: "9:45 to 10:15 AM New York" },
  { id: "close", label: "Before the close", note: "3:30 to 4:00 PM New York" },
];

/** Gap taken off a timed plan's interval so the chosen time, not the last run's clock, sets each buy. */
const SLACK_SEC = 7_200;

/** The signed rules for a buy time, or null when the plan needs none. A day only applies to weekly or longer plans. */
export function timingRules(time: BuyTime, day: BuyDay, intervalSec: number): PlanRules | null {
  const rules: PlanRules = { v: 1 };
  if (day !== "any" && intervalSec >= 604_800) rules.weekdays = [day];
  if (time !== "any") rules.window = { ...BUY_WINDOWS[time] };
  return rules.weekdays || rules.window ? rules : null;
}

/**
 * The interval to put on-chain. With a fixed interval a 9:45 buy would drift (a US clock change moves it an
 * hour and it misses its window for a week), so timed plans fall due 2 hours early and wait for the window.
 */
export const planInterval = (intervalSec: number, rules: PlanRules | null) => (rules ? intervalSec - SLACK_SEC : intervalSec);

const STEP_MS = 15 * 60_000;

/**
 * The first moment at or after `from` when the market is open and the plan's day and time rules allow a
 * buy. Price rules are ignored (they depend on future prices). null if none within 60 days.
 */
export function nextBuyAt(from: Date, chainId: number, stockToken: string, rules: PlanRules | null): Date | null {
  const timeOnly = rules && (rules.weekdays || rules.window) ? ({ v: 1, weekdays: rules.weekdays, window: rules.window } as PlanRules) : null;
  const allowed = (t: Date) =>
    stockMarketWait(chainId, stockToken, t) === null && (!timeOnly || evaluateRules(timeOnly, { now: t, price: 0, history: [] }).run);
  if (allowed(from)) return from;
  const end = from.getTime() + 60 * 86_400_000;
  for (let t = Math.ceil(from.getTime() / STEP_MS) * STEP_MS; t <= end; t += STEP_MS) {
    if (allowed(new Date(t))) return new Date(t);
  }
  return null;
}

/** "Mon, Dec 7, 8:15 PM" in the viewer's own time zone. */
export const localWhen = (d: Date) => d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
