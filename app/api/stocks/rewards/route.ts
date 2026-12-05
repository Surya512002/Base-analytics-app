import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { waitingRewards } from "@/lib/lending/merkl-rewards";

export const dynamic = "force-dynamic";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** Merkl rewards waiting for a wallet on Base. */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "merkl-rewards", 20);
  if (limited) return limited;
  const address = new URL(req.url).searchParams.get("address") ?? "";
  if (!ADDRESS_RE.test(address)) return NextResponse.json({ ok: false, error: "Invalid wallet." }, { status: 400 });
  try {
    const r = await fetch(`https://api.merkl.xyz/v4/users/${address}/rewards?chainId=8453`, { signal: AbortSignal.timeout(12_000), next: { revalidate: 60 } });
    if (!r.ok) throw new Error(`Merkl ${r.status}`);
    return NextResponse.json({ ok: true, rewards: waitingRewards(await r.json()) });
  } catch (e) {
    console.error("[/api/stocks/rewards]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Rewards are unavailable right now." }, { status: 502 });
  }
}
