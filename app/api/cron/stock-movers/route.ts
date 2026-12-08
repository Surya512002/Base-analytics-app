import { NextResponse } from "next/server";
import { pickMovers, groupByTopMover, moverMessage } from "@/lib/alerts/stock-movers";
import { listAllOptedInUsers, sendBaseNotification } from "@/lib/base/notifications-client";
import { alchemyRpcForKey, getAlchemyKey } from "@/lib/constants/env";
import { fetchMarketSummaries } from "@/lib/launchpad/dexscreener";
import { MIN_CARD_LIQUIDITY_USD } from "@/lib/og/token-card-data";
import { alchemyDeps } from "@/lib/plans/history-server";
import { BASE_OFFICIAL_STOCKS } from "@/lib/stocks/base-verified";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

// shortcut: reads at most this many opted-in wallets per run; page through them if the app grows past it.
const MAX_WALLETS = 2000;
const BALANCE_BATCH = 50;

function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return process.env.NODE_ENV === "development";
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

/** Once a day: each wallet that turned on notifications hears about the biggest 24-hour mover it holds, if any moved 3% or more. */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = getAlchemyKey();
  if (!(process.env.BASE_DASHBOARD_API_KEY?.trim() || process.env.BASE_NOTIFICATIONS_API_KEY?.trim()) || !key) {
    return NextResponse.json({ ok: true, sent: 0, skipped: "notification or Alchemy key not set" });
  }

  const stocks = BASE_OFFICIAL_STOCKS.map((s) => ({ token: s.address.toLowerCase(), ticker: getTokenizedStockByAddress(s.address)?.underlyingTicker ?? s.symbol }));
  const movers = pickMovers(stocks, await fetchMarketSummaries(stocks.map((s) => s.token)), MIN_CARD_LIQUIDITY_USD);
  if (movers.length === 0) return NextResponse.json({ ok: true, movers: 0, sent: 0 });

  const wallets = (await listAllOptedInUsers()).slice(0, MAX_WALLETS);
  const deps = alchemyDeps(alchemyRpcForKey(key));
  const held = new Map<string, Set<string>>();
  for (let i = 0; i < wallets.length; i += BALANCE_BATCH) {
    const chunk = wallets.slice(i, i + BALANCE_BATCH);
    const results = await deps
      .rpcBatch(chunk.map((w) => ({ method: "alchemy_getTokenBalances", params: [w, movers.map((m) => m.token)] })))
      .catch(() => chunk.map(() => null));
    results.forEach((r, j) => {
      const balances = (r as { tokenBalances?: Array<{ contractAddress: string; tokenBalance: string | null }> } | null)?.tokenBalances ?? [];
      const tokens = new Set(balances.filter((b) => b.tokenBalance && BigInt(b.tokenBalance) > BigInt(0)).map((b) => b.contractAddress.toLowerCase()));
      if (tokens.size > 0) held.set(chunk[j]!, tokens);
    });
  }

  let sent = 0;
  for (const { mover, wallets: group } of groupByTopMover(movers, held).values()) {
    for (let i = 0; i < group.length; i += 1000) {
      try {
        const r = await sendBaseNotification({ walletAddresses: group.slice(i, i + 1000), ...moverMessage(mover), targetPath: "/lend?view=portfolio" });
        sent += r.sentCount ?? 0;
      } catch (e) {
        console.warn("[cron/stock-movers]", mover.ticker, e instanceof Error ? e.message : e);
      }
    }
  }
  return NextResponse.json({ ok: true, movers: movers.length, holders: held.size, sent });
}
