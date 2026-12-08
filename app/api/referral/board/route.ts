import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { readBoard, weekOf } from "@/lib/referral/invite-board";
import { getReadyRedis } from "@/lib/redis-cache";

export const dynamic = "force-dynamic";

/** This week's top inviters, by invite fees checked on Base. Wallets are shortened: rank and amount only. */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "ref-board", 30);
  if (limited) return limited;
  const redis = await getReadyRedis();
  if (!redis) return NextResponse.json({ ok: false, error: "Not available." }, { status: 503 });
  try {
    const rows = (await readBoard(redis)).map((r) => ({ wallet: `${r.wallet.slice(0, 6)}…${r.wallet.slice(-4)}`, usd: Math.round(r.usd * 100) / 100 }));
    return NextResponse.json({ ok: true, week: weekOf(new Date()), rows }, { headers: { "Cache-Control": "public, s-maxage=60" } });
  } catch (e) {
    console.error("[/api/referral/board]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Board unavailable right now." }, { status: 502 });
  }
}
