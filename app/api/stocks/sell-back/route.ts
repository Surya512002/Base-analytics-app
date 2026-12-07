import { NextResponse } from "next/server";
import { formatUnits, parseUnits, type Address } from "viem";
import { limitByIp } from "@/lib/api/rate-limit";
import { quoteLaunchSwap } from "@/lib/launchpad/dex";
import { LAUNCHPAD_TRADING_FEE_BPS, splitGrossAmount } from "@/lib/launchpad/fees";
import { USDC_BASE, USDC_DECIMALS } from "@/lib/launchpad/tokens-base";
import { SELL_BACK_PROBE_USD, sellBackLossPct } from "@/lib/stocks/sell-back";
import { isLiveStockAddress } from "@/lib/stocks/tokenized-stocks-registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const TTL_MS = 10 * 60_000;
const cache = new Map<string, { at: number; lossPct: number }>();

/** A $20 buy and its sale straight back on the live pools, app fee included. Null if either side has no quote. */
async function measure(token: Address): Promise<number | null> {
  const quote = (direction: "buy" | "sell", amountIn: bigint) =>
    quoteLaunchSwap({ token, direction, amountIn, slippageBps: 100, dex: "auto", quoteToken: USDC_BASE as Address, allowUsdcHop: false, compareViaUsdc: true });
  const net = (gross: bigint) => splitGrossAmount(gross, LAUNCHPAD_TRADING_FEE_BPS).net;

  const buy = await quote("buy", net(parseUnits(String(SELL_BACK_PROBE_USD), USDC_DECIMALS)));
  if (!buy.hasLiquidity || buy.amountOut <= BigInt(0)) return null;
  const sell = await quote("sell", net(buy.amountOut));
  if (!sell.hasLiquidity || sell.amountOut <= BigInt(0)) return null;
  return sellBackLossPct(SELL_BACK_PROBE_USD, Number(formatUnits(sell.amountOut, USDC_DECIMALS)));
}

/** GET /api/stocks/sell-back?token=0x… → { lossPct } for a listed stock, or { lossPct: null } when it can't be read. */
export async function GET(req: Request) {
  const limited = await limitByIp(req, "stocks-sell-back", 200);
  if (limited) return limited;
  const token = new URL(req.url).searchParams.get("token")?.trim().toLowerCase() ?? "";
  if (!isLiveStockAddress(token)) return NextResponse.json({ error: "Not a listed stock" }, { status: 400 });

  let hit = cache.get(token);
  if (!hit || Date.now() - hit.at > TTL_MS) {
    const lossPct = await measure(token as Address).catch((e) => {
      console.error("[stocks/sell-back]", e);
      return null;
    });
    // Only a real reading is kept; a failed one is tried again on the next request.
    if (lossPct == null) return NextResponse.json({ lossPct: null }, { headers: { "Cache-Control": "no-store" } });
    hit = { at: Date.now(), lossPct };
    if (cache.size > 2000) cache.clear(); // keys come from requests; cap memory
    cache.set(token, hit);
  }
  return NextResponse.json({ lossPct: hit.lossPct, readAt: hit.at }, { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=600" } });
}
