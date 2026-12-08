import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { sendBaseNotification } from "@/lib/base/notifications-client";
import { alchemyRpcForKey, getAlchemyKey } from "@/lib/constants/env";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { fetchDexScreenerBatch, pickBestPair, summarizePair } from "@/lib/launchpad/dexscreener";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { MIN_CARD_LIQUIDITY_USD } from "@/lib/og/token-card-data";
import { alchemyDeps } from "@/lib/plans/history-server";
import { fetchEthUsd } from "@/lib/prices/eth-usd";
import { addToBoard, claimPaidTrade } from "@/lib/referral/invite-board";
import { matchInvitePayments, type AssetTransfer, type InvitePayment } from "@/lib/referral/invite-earnings";
import { getReadyRedis } from "@/lib/redis-cache";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";
import { createPublicOnlyBaseClient } from "@/lib/utils/base-rpc";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HASH = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
/** Only trades from about the last hour: old ones were either counted already or never reported. */
const MAX_AGE_BLOCKS = BigInt(1800);

/** USD value of one fee payment from live prices, or 0 when there is no live price (never a guess). */
async function usdOf(p: InvitePayment): Promise<number> {
  if (p.token === null) return p.amount * (await fetchEthUsd());
  if (p.token === USDC_BASE.toLowerCase()) return p.amount;
  if (!getTokenizedStockByAddress(p.token)) return 0;
  const pairs = await fetchDexScreenerBatch([p.token]).catch(() => null);
  const m = summarizePair(p.token, pickBestPair((pairs?.get(p.token) ?? []).filter((x) => x.baseToken?.address?.toLowerCase() === p.token)));
  return (m.liquidityUsd ?? 0) >= MIN_CARD_LIQUIDITY_USD && m.priceUsd ? p.amount * m.priceUsd : 0;
}

const money = (usd: number) => (usd < 0.01 ? "under $0.01" : usd.toLocaleString("en-US", { style: "currency", currency: "USD" }));

/**
 * A trader's app reports a stock trade that paid their inviter. Nothing in the request is trusted: the
 * fee is read from the transaction's own transfers on Base (an inviter half matched by an equal treasury
 * half from the same wallet), then counted once on the weekly board and announced to the inviter.
 */
export async function POST(req: Request) {
  const limited = await limitByIp(req, "ref-paid", 20);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { hash?: unknown; inviter?: unknown } | null;
  const hash = typeof body?.hash === "string" ? body.hash.toLowerCase() : "";
  const inviter = typeof body?.inviter === "string" ? body.inviter.toLowerCase() : "";
  if (!HASH.test(hash) || !ADDRESS.test(inviter)) return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  const key = getAlchemyKey();
  const redis = await getReadyRedis();
  if (!key || !redis) return NextResponse.json({ ok: false, error: "Not available." }, { status: 503 });

  try {
    const client = createPublicOnlyBaseClient();
    const [receipt, head] = await Promise.all([client.getTransactionReceipt({ hash: hash as `0x${string}` }), client.getBlockNumber()]);
    if (receipt.status !== "success" || head - receipt.blockNumber > MAX_AGE_BLOCKS) return NextResponse.json({ ok: true, counted: false });

    const block = `0x${receipt.blockNumber.toString(16)}`;
    const query = (toAddress: string) => ({
      method: "alchemy_getAssetTransfers",
      params: [{ fromBlock: block, toBlock: block, toAddress, category: ["external", "internal", "erc20"], excludeZeroValue: true, withMetadata: true, maxCount: "0x3e8" }],
    });
    const deps = alchemyDeps(alchemyRpcForKey(key));
    const read = async () => {
      const [toInviter, toTreasury] = await deps.rpcBatch([query(inviter), query(LAUNCHPAD_TREASURY)]);
      const inTx = (r: unknown) => ((r as { transfers?: AssetTransfer[] } | null)?.transfers ?? []).filter((t) => t.hash.toLowerCase() === hash);
      return matchInvitePayments(inTx(toInviter), inTx(toTreasury));
    };
    let paid = await read();
    if (paid.length === 0) {
      // The transfer index can trail the chain by a few seconds.
      await new Promise((r) => setTimeout(r, 4000));
      paid = await read();
    }
    if (paid.length === 0 || !(await claimPaidTrade(redis, hash))) return NextResponse.json({ ok: true, counted: false });

    const usd = (await Promise.all(paid.map(usdOf))).reduce((a, b) => a + b, 0);
    await addToBoard(redis, inviter, usd);
    const stock = paid.map((p) => (p.token ? getTokenizedStockByAddress(p.token)?.underlyingTicker : null)).find(Boolean);
    if (process.env.BASE_DASHBOARD_API_KEY?.trim() || process.env.BASE_NOTIFICATIONS_API_KEY?.trim()) {
      await sendBaseNotification({
        walletAddresses: [inviter],
        title: "You earned an invite fee",
        message: `${usd > 0 ? money(usd) : `${paid[0]!.amount.toPrecision(3)} ${paid[0]!.symbol}`} from a friend's ${stock ? `${stock} ` : "stock "}trade. It's already in your wallet.`,
        targetPath: "/lend?view=portfolio",
      }).catch((e) => console.warn("[/api/referral/paid] notify", e instanceof Error ? e.message : e));
    }
    return NextResponse.json({ ok: true, counted: true });
  } catch (e) {
    console.error("[/api/referral/paid]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "Couldn't check that trade." }, { status: 502 });
  }
}
