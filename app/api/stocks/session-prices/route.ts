import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { fetchSessionPrices, type SessionPrices } from "@/lib/stocks/session-prices";
import { TOKENIZED_STOCKS_REGISTRY } from "@/lib/stocks/tokenized-stocks-registry";

export const dynamic = "force-dynamic";

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; data: SessionPrices | null }>();
/** Only the stocks the app lists, so this can't be used to fetch anything else. */
const TICKERS = new Set(TOKENIZED_STOCKS_REGISTRY.map((s) => s.underlyingTicker.toUpperCase()));

/** The real stock's last close, previous close and pre-market / after-hours price, for the chart. */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "session-prices", 60);
  if (limited) return limited;
  const ticker = (new URL(req.url).searchParams.get("ticker") ?? "").toUpperCase();
  if (!TICKERS.has(ticker)) return NextResponse.json({ ok: false, error: "Unknown stock." }, { status: 400 });
  const hit = cache.get(ticker);
  const headers = { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" };
  if (hit && Date.now() - hit.at < TTL_MS) return NextResponse.json({ ok: true, prices: hit.data }, { headers });
  try {
    const data = await fetchSessionPrices(ticker);
    if (cache.size > 500) cache.clear();
    cache.set(ticker, { at: Date.now(), data });
    return NextResponse.json({ ok: true, prices: data }, { headers });
  } catch (e) {
    console.warn("[/api/stocks/session-prices]", ticker, e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Stock market prices are unavailable right now." }, { status: 502 });
  }
}
