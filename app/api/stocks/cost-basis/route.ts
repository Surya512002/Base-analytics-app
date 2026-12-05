import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { alchemyRpcForKey, getAlchemyKey } from "@/lib/constants/env";
import { alchemyDeps } from "@/lib/plans/history-server";
import { loadCostBasis } from "@/lib/stocks/cost-basis-server";

export const dynamic = "force-dynamic";

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const TTL_MS = 30_000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; body: object }>();

/** What a wallet paid for its tokenized stocks, from its public transfers on Base. */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "cost-basis", 20);
  if (limited) return limited;
  const params = new URL(req.url).searchParams;
  const address = (params.get("address") ?? "").toLowerCase();
  if (!ADDRESS_RE.test(address)) return NextResponse.json({ ok: false, error: "Invalid wallet." }, { status: 400 });
  const key = getAlchemyKey();
  if (!key) return NextResponse.json({ ok: false, error: "Trade history is not available." }, { status: 503 });

  const hit = cache.get(address);
  // `fresh` is sent right after a trade, when the cached answer is already out of date.
  if (hit && !params.has("fresh") && Date.now() - hit.at < TTL_MS) return NextResponse.json(hit.body);
  try {
    const body = { ok: true, ...(await loadCostBasis(address, alchemyDeps(alchemyRpcForKey(key)))) };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(address, { at: Date.now(), body });
    return NextResponse.json(body);
  } catch (e) {
    console.error("[/api/stocks/cost-basis]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Trade history is unavailable right now." }, { status: 502 });
  }
}
