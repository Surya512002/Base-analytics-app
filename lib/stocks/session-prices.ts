/**
 * The real stock's prices around the US trading day: the regular-session price (live while the market is
 * open, otherwise the last close), the close before that, and the latest pre-market or after-hours trade.
 * Read from Yahoo Finance's public chart data on the server; anything missing stays null, never guessed.
 */

export type SessionPrices = {
  /** Regular-session price and its time (unix seconds). The last close when the market isn't open. */
  regular: { price: number; at: number } | null;
  /** True while the regular session is trading, so `regular` is live. */
  regularOpen: boolean;
  /** Close of the session before `regular`. */
  previousClose: number | null;
  /** Latest trade outside regular hours, when it is from the current or just-finished extended session. */
  extended: { session: "pre" | "after"; price: number; at: number } | null;
};

type YahooChart = {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        regularMarketTime?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        gmtoffset?: number;
        currentTradingPeriod?: { regular?: { start?: number; end?: number } };
      };
      timestamp?: number[];
      indicators?: { quote?: Array<{ close?: Array<number | null> }> };
    }>;
  };
};

/** An extended-hours trade older than this belongs to an earlier day. */
const EXTENDED_MAX_AGE_SEC = 16 * 3600;
const PRE_START = 4 * 60;
const REGULAR_START = 9 * 60 + 30;
const REGULAR_END = 16 * 60;
const POST_END = 20 * 60;

const positive = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null);

/** Pure: turns Yahoo's chart answer into session prices. */
export function parseYahooChart(body: unknown, nowSec = Math.floor(Date.now() / 1000)): SessionPrices | null {
  const r = (body as YahooChart)?.chart?.result?.[0];
  const meta = r?.meta;
  if (!meta) return null;
  const price = positive(meta.regularMarketPrice);
  const at = positive(meta.regularMarketTime);
  const period = meta.currentTradingPeriod?.regular;
  const regularOpen = Boolean(period?.start && period?.end && nowSec >= period.start && nowSec < period.end);

  let extended: SessionPrices["extended"] = null;
  const times = r.timestamp ?? [];
  const closes = r.indicators?.quote?.[0]?.close ?? [];
  for (let i = Math.min(times.length, closes.length) - 1; i >= 0; i--) {
    const p = positive(closes[i]);
    if (p == null) continue;
    const t = times[i]!;
    // Minutes since midnight at the exchange (gmtoffset is the exchange's offset from UTC, in seconds).
    const minute = Math.floor((((t + (meta.gmtoffset ?? 0)) % 86_400) + 86_400) % 86_400 / 60);
    const session = minute >= PRE_START && minute < REGULAR_START ? "pre" : minute >= REGULAR_END && minute < POST_END ? "after" : null;
    if (session && nowSec - t <= EXTENDED_MAX_AGE_SEC && !regularOpen) extended = { session, price: p, at: t };
    break;
  }

  if (price == null && extended == null) return null;
  return {
    regular: price != null && at != null ? { price, at } : null,
    regularOpen,
    previousClose: positive(meta.previousClose) ?? positive(meta.chartPreviousClose),
    extended,
  };
}

/** Yahoo writes share classes with a dash (BRK-B), not a dot. */
export const yahooSymbol = (ticker: string) => ticker.trim().toUpperCase().replace(/\./g, "-");

export async function fetchSessionPrices(ticker: string): Promise<SessionPrices | null> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol(ticker))}?interval=5m&range=1d&includePrePost=true`;
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0", accept: "application/json" }, signal: AbortSignal.timeout(6_000), cache: "no-store" });
  if (!r.ok) throw new Error(`stock prices ${r.status}`);
  return parseYahooChart(await r.json());
}
