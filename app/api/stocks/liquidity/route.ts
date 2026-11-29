import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { TOKENIZED_STOCKS_REGISTRY, isLiveStockAddress } from "@/lib/stocks/tokenized-stocks-registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TTL_MS = 5 * 60_000;
/** DexScreener's most tokens per request. */
const BATCH = 30;
let cache: { at: number; liquidity: Record<string, number> } | null = null;

/** Pooled USD per live stock token. Throws if any part can't be read: a gap would look like "no pool". */
async function readLiquidity(): Promise<Record<string, number>> {
  const live = TOKENIZED_STOCKS_REGISTRY.map((s) => s.address.toLowerCase()).filter(isLiveStockAddress);
  const chunks = Array.from({ length: Math.ceil(live.length / BATCH) }, (_, i) => live.slice(i * BATCH, (i + 1) * BATCH));
  const replies = await Promise.all(
    chunks.map(async (chunk) => {
      const res = await fetch(`https://api.dexscreener.com/tokens/v1/base/${chunk.join(",")}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
      if (!res.ok) throw new Error(`DexScreener ${res.status}`);
      return (await res.json()) as Array<{ baseToken?: { address?: string }; liquidity?: { usd?: number } }>;
    })
  );
  const wanted = new Set(live);
  const out: Record<string, number> = {};
  for (const pair of replies.flat()) {
    const token = pair.baseToken?.address?.toLowerCase() ?? "";
    const usd = Number(pair.liquidity?.usd) || 0;
    if (wanted.has(token) && usd > 0) out[token] = Math.round((out[token] ?? 0) + usd);
  }
  if (Object.keys(out).length === 0) throw new Error("DexScreener showed no stock pools");
  return out;
}

/** GET /api/stocks/liquidity → { liquidity: { <stock address>: pooled USD } }; stocks without a pool are absent. */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "stocks-liquidity", 60);
  if (limited) return limited;
  try {
    if (!cache || Date.now() - cache.at > TTL_MS) cache = { at: Date.now(), liquidity: await readLiquidity() };
  } catch (e) {
    console.error("[stocks/liquidity]", e);
    // An older real reading beats none; with neither, say so.
    if (!cache) return NextResponse.json({ error: "Liquidity is unavailable right now" }, { status: 503 });
  }
  return NextResponse.json({ liquidity: cache.liquidity, readAt: cache.at }, { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } });
}
