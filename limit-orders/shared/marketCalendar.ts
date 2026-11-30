// US stock market hours. Pure TypeScript, no imports, so the app and the keeper run the exact same code.

// shortcut: NYSE's published calendar for 2026 and 2027; add later years before 2028
// (nyse.com/markets/hours-calendars). A year that is not listed counts as closed, so nothing buys blind.
const KNOWN_YEARS = new Set(["2026", "2027"]);
const HOLIDAYS = new Set([
  "2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25",
  "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24",
]);
/** Days the market shuts at 1:00 PM. */
const EARLY_CLOSES = new Set(["2026-11-27", "2026-12-24", "2027-11-26"]);
/** NYSE Arca and Nasdaq add a 9 PM to 4 AM session from the evening of this date. */
const OVERNIGHT_FROM = "2026-12-06";

const OPEN_MIN = 9 * 60 + 30;

export type Session = "regular" | "pre" | "after" | "overnight" | "closed";

export interface MarketState {
  session: Session;
  /** Why it is closed; unset while any session is running. */
  closed?: "weekend" | "holiday" | "night" | "calendar";
  /** True when the regular session ends at 1:00 PM today. */
  early: boolean;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ET = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The date, weekday (0 = Sunday) and minutes after midnight on the exchange's clock. */
export function easternTime(now: Date): { date: string; weekday: number; minutes: number } {
  const p: Record<string, string> = {};
  for (const part of ET.formatToParts(now)) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: DAY_NAMES.indexOf(p.weekday!), minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

const isTradingDay = (t: { date: string; weekday: number }) =>
  t.weekday >= 1 && t.weekday <= 5 && KNOWN_YEARS.has(t.date.slice(0, 4)) && !HOLIDAYS.has(t.date);

export function marketState(now: Date): MarketState {
  const t = easternTime(now);
  const early = EARLY_CLOSES.has(t.date);
  const trading = isTradingDay(t);
  const m = t.minutes;
  if (trading) {
    const close = (early ? 13 : 16) * 60;
    if (m >= OPEN_MIN && m < close) return { session: "regular", early };
    if (m >= 4 * 60 && m < OPEN_MIN) return { session: "pre", early };
    if (m >= close && m < 20 * 60) return { session: "after", early };
    if (m < 4 * 60 && t.date > OVERNIGHT_FROM) return { session: "overnight", early };
  }
  // The evening session belongs to the next trading day (Sunday night opens Monday).
  if (m >= 21 * 60 && t.date >= OVERNIGHT_FROM && isTradingDay(easternTime(new Date(now.getTime() + 86_400_000)))) {
    return { session: "overnight", early };
  }
  const closed = !KNOWN_YEARS.has(t.date.slice(0, 4)) ? "calendar" : t.weekday === 0 || t.weekday === 6 ? "weekend" : HOLIDAYS.has(t.date) ? "holiday" : "night";
  return { session: "closed", closed, early };
}

/** Markets that trade around the clock on Base mainnet (WETH, cbBTC). Everything else is treated as a stock. */
const ALWAYS_OPEN = new Set(["0x4200000000000000000000000000000000000006", "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf"]);

/**
 * Why a recurring stock plan must wait for the market, or null when it may run. The price feed stays
 * "fresh" on-chain for up to 25 hours after it stops moving, so without this a plan could buy on a
 * weekend or holiday at an old price. Mainnet only: test networks have mock stocks.
 */
export function stockMarketWait(chainId: number, stockToken: string, now: Date): string | null {
  if (chainId !== 8453 || ALWAYS_OPEN.has(stockToken.toLowerCase())) return null;
  const s = marketState(now);
  if (s.session === "regular") return null;
  if (s.closed === "weekend") return "the US market is closed for the weekend";
  if (s.closed === "holiday") return "the US market is closed for a holiday";
  if (s.closed === "calendar") return "the market calendar for this year is not loaded yet";
  return "the US market is outside regular hours (9:30 AM to 4:00 PM New York time)";
}
