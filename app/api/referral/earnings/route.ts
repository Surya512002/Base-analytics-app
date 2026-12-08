import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { alchemyRpcForKey, getAlchemyKey } from "@/lib/constants/env";
import { alchemyDeps } from "@/lib/plans/history-server";
import { loadInviteEarnings } from "@/lib/referral/invite-earnings";
import { inviteUsd } from "@/lib/referral/invite-usd";

export const dynamic = "force-dynamic";

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const TTL_MS = 60_000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; body: object }>();

/** Invite fees a wallet has received on stock trades, from its public transfers on Base. */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "invite-earnings", 20);
  if (limited) return limited;
  const address = (new URL(req.url).searchParams.get("address") ?? "").toLowerCase();
  if (!ADDRESS_RE.test(address)) return NextResponse.json({ ok: false, error: "Invalid wallet." }, { status: 400 });
  const key = getAlchemyKey();
  if (!key) return NextResponse.json({ ok: false, error: "Earnings are not available." }, { status: 503 });

  const hit = cache.get(address);
  if (hit && Date.now() - hit.at < TTL_MS) return NextResponse.json(hit.body);
  try {
    const earned = await loadInviteEarnings(address, alchemyDeps(alchemyRpcForKey(key)));
    const body = { ok: true, ...earned, ...(await inviteUsd(earned.payments)) };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(address, { at: Date.now(), body });
    return NextResponse.json(body);
  } catch (e) {
    console.error("[/api/referral/earnings]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Earnings are unavailable right now." }, { status: 502 });
  }
}
