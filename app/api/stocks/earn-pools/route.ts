import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { buildEarnPools } from "@/lib/lending/earn-pools";
import { getLiveBeefyAndAeroRates, VERIFIED_BEEFY_STOCK_DETAILS } from "@/lib/lending/unified-comparison";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET /api/stocks/earn-pools → { pools } with today's rate and its recent range. A pool that can't be read is left out. */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "stocks-earn-pools", 60);
  if (limited) return limited;
  const rates = await getLiveBeefyAndAeroRates();
  if (Object.keys(rates.beefy).length === 0) return NextResponse.json({ error: "Pool rates are unavailable right now" }, { status: 503 });
  let missed = false;
  const pools = await buildEarnPools(rates.beefy, VERIFIED_BEEFY_STOCK_DETAILS, async (vaultId) => {
    try {
      const res = await fetch(`https://data.beefy.finance/api/v2/apys?vault=${encodeURIComponent(vaultId)}&bucket=1d_1M`, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`Beefy history ${res.status}`);
      return await res.json();
    } catch (e) {
      missed = true;
      throw e;
    }
  });
  // A list with gaps from a slow reply must not be cached as if it were the whole list.
  return NextResponse.json({ pools }, { headers: { "Cache-Control": missed ? "no-store" : "public, s-maxage=300, stale-while-revalidate=600" } });
}
