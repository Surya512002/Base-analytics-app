import { fetchDexScreenerBatch, pickBestPair, summarizePair } from "@/lib/launchpad/dexscreener";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { MIN_CARD_LIQUIDITY_USD } from "@/lib/og/token-card-data";
import { fetchEthUsd } from "@/lib/prices/eth-usd";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";
import type { InvitePayment } from "./invite-earnings";

/**
 * Invite fee payments in US dollars from live prices: ETH from Chainlink, USDC at $1, stocks from their Base pool.
 * Each asset is priced once. A payment with no live price is left out of `usd` and counted in `unpriced` (never guessed).
 */
export async function inviteUsd(payments: InvitePayment[]): Promise<{ usd: number; unpriced: number }> {
  const usdc = USDC_BASE.toLowerCase();
  const stocks = [...new Set(payments.map((p) => p.token).filter((t): t is string => t !== null && t !== usdc && Boolean(getTokenizedStockByAddress(t))))];
  const [ethUsd, pairs] = await Promise.all([
    payments.some((p) => p.token === null) ? fetchEthUsd() : 0,
    stocks.length ? fetchDexScreenerBatch(stocks).catch(() => null) : null,
  ]);
  const price = (token: string | null): number => {
    if (token === null) return ethUsd;
    if (token === usdc) return 1;
    if (!stocks.includes(token)) return 0;
    const m = summarizePair(token, pickBestPair((pairs?.get(token) ?? []).filter((x) => x.baseToken?.address?.toLowerCase() === token)));
    return (m.liquidityUsd ?? 0) >= MIN_CARD_LIQUIDITY_USD && m.priceUsd ? m.priceUsd : 0;
  };
  const prices = new Map<string | null, number>();
  let usd = 0;
  let unpriced = 0;
  for (const p of payments) {
    if (!prices.has(p.token)) prices.set(p.token, price(p.token));
    const each = prices.get(p.token)!;
    if (each > 0) usd += p.amount * each;
    else unpriced += 1;
  }
  return { usd, unpriced };
}
