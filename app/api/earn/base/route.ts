import { NextResponse } from "next/server";
import { createPublicClient, isAddress, parseAbi } from "viem";
import { createBaseHttpTransport } from "@/lib/utils/base-rpc";
import { base } from "viem/chains";
import { limitByIp } from "@/lib/api/rate-limit";
import { BUILDER_CODE } from "@/lib/constants/env";
import {
  BASE_EARN_API,
  REVIEWED_EARN_VAULTS,
  checkDepositCalls,
  checkWithdrawCalls,
  normalizeVault,
  type EarnPosition,
  type EarnVault,
} from "@/lib/earn/base-earn";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const client = createPublicClient({ chain: base, transport: createBaseHttpTransport() });
const ASSET = parseAbi(["function asset() view returns (address)"]);

// shortcut: per-instance memory, so each server instance reads Base once per 10 minutes; fine at this traffic.
const checkedAt = new Map<string, { ok: boolean; at: number }>();

/** A reviewed vault whose asset() on Base is still the token the catalog names. */
async function onchainOk(vault: string, asset: string): Promise<boolean> {
  const key = vault.toLowerCase();
  const reviewed = REVIEWED_EARN_VAULTS[key];
  if (!reviewed || reviewed.asset !== asset.toLowerCase()) return false;
  const hit = checkedAt.get(key);
  if (hit && Date.now() - hit.at < 600_000) return hit.ok;
  let ok = false;
  try {
    const live = await client.readContract({ address: vault as `0x${string}`, abi: ASSET, functionName: "asset" });
    ok = live.toLowerCase() === reviewed.asset;
  } catch {
    ok = false;
  }
  checkedAt.set(key, { ok, at: Date.now() });
  return ok;
}

async function earn(path: string, body?: unknown) {
  const res = await fetch(`${BASE_EARN_API}${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) throw new Error(typeof json?.errorMessage === "string" ? json.errorMessage : `Base Earn ${res.status}`);
  return json ?? {};
}

async function vaults(): Promise<EarnVault[]> {
  const rows = ((await earn("/lend/vaults?network=base")).vaults ?? []) as Record<string, unknown>[];
  const out = await Promise.all(
    rows.map(async (r) => {
      const asset = (r.asset as { address?: string } | undefined)?.address ?? "";
      return normalizeVault(r, typeof r.vaultAddress === "string" && (await onchainOk(r.vaultAddress, asset)));
    })
  );
  return out.filter((v): v is EarnVault => v !== null);
}

/** GET /api/earn/base?address=0x… → { vaults, positions } */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "earn-base", 60);
  if (limited) return limited;
  const address = new URL(req.url).searchParams.get("address");
  try {
    const [list, positions] = await Promise.all([
      vaults(),
      address && isAddress(address)
        ? earn(`/lend/positions?address=${address}`).then((j) =>
            ((j.positions ?? []) as EarnPosition[]).map((p) => ({ vaultId: p.vaultId, shares: String(p.shares), assets: String(p.assets) }))
          )
        : Promise.resolve([] as EarnPosition[]),
    ]);
    return NextResponse.json({ vaults: list, positions }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Base Earn is not answering right now. Try again in a minute." }, { status: 503 });
  }
}

/** POST { action: "deposit" | "withdraw", address, vaultId, assets } → { calls } checked call by call. */
export async function POST(req: Request) {
  const limited = await limitByIp(req, "earn-base-build", 30);
  if (limited) return limited;
  const b = (await req.json().catch(() => null)) as { action?: string; address?: string; vaultId?: string; assets?: string } | null;
  if (!b || (b.action !== "deposit" && b.action !== "withdraw") || !b.address || !isAddress(b.address) || typeof b.vaultId !== "string" || !/^[1-9]\d{0,30}$/.test(b.assets ?? "")) {
    return NextResponse.json({ error: "Check the amount and try again." }, { status: 400 });
  }
  try {
    const vault = (await vaults()).find((v) => v.id === b.vaultId);
    if (!vault) return NextResponse.json({ error: "This pool is no longer listed." }, { status: 404 });
    if (!vault.checked) return NextResponse.json({ error: "This pool hasn't passed our contract check, so it can't be used here." }, { status: 403 });
    if (b.action === "deposit" && vault.paused) return NextResponse.json({ error: "Deposits to this pool are paused." }, { status: 409 });
    if (b.action === "withdraw" && vault.withdrawal !== "instant") {
      return NextResponse.json({ error: "This pool queues withdrawals, which the app doesn't do yet." }, { status: 409 });
    }
    const assets = BigInt(b.assets!);
    const body =
      b.action === "deposit"
        ? { address: b.address, vaultId: vault.id, assets: b.assets, builderCode: BUILDER_CODE }
        : { address: b.address, vaultId: vault.id, assets: b.assets, maxSlippageBps: 50, builderCode: BUILDER_CODE };
    const built = await earn(b.action === "deposit" ? "/lend/deposit" : "/lend/withdraw", body);
    if (built.chainId !== "0x2105" || typeof built.from !== "string" || built.from.toLowerCase() !== b.address.toLowerCase()) {
      throw new Error("reply is not for this wallet on Base");
    }
    const raw = (built.calls ?? []) as { to?: unknown; data?: unknown; value?: unknown }[];
    const calls = b.action === "deposit" ? checkDepositCalls(raw, { user: b.address, vault, assets }) : checkWithdrawCalls(raw, { user: b.address, vault, assets });
    return NextResponse.json({ calls }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    // Base's own refusals (such as not enough balance) are shown; anything that failed our check is not sent.
    return NextResponse.json({ error: msg ? `Not sent: ${msg}.` : "Not sent. Try again." }, { status: 502 });
  }
}
