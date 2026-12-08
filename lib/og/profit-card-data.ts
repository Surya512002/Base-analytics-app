import { erc20Abi, formatUnits, type Address } from "viem";
import { alchemyRpcForKey, getAlchemyKey } from "@/lib/constants/env";
import { fetchDexScreenerBatch, pickBestPair, summarizePair } from "@/lib/launchpad/dexscreener";
import { alchemyDeps } from "@/lib/plans/history-server";
import { holdingResult } from "@/lib/stocks/cost-basis";
import { loadCostBasis } from "@/lib/stocks/cost-basis-server";
import { getTokenizedStockBySymbol } from "@/lib/stocks/tokenized-stocks-registry";
import { createPublicOnlyBaseClient } from "@/lib/utils/base-rpc";
import { MIN_CARD_LIQUIDITY_USD } from "./token-card-data";

export type ProfitCardData = {
  address: string;
  symbol: string;
  ticker: string;
  name: string;
  /** Percent only: the link can't prove who shared it, so dollars would show anyone's holding size. */
  gainPct: number;
  asOf: Date;
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TTL_MS = 5 * 60_000;
const CACHE_MAX = 300;
const cache = new Map<string, { at: number; data: ProfitCardData | null }>();

/**
 * A wallet's profit or loss on one stock it holds, worked out here from its own purchases on Base and the
 * live pool price. Nothing comes from the link, so nobody can make the app picture a gain that isn't real.
 * Null when the stock isn't held, its purchase price isn't known, or the pool is too thin to price it.
 */
export async function profitCardData(wallet: string, symbol: string): Promise<ProfitCardData | null> {
  const stock = getTokenizedStockBySymbol(symbol);
  const key = getAlchemyKey();
  if (!ADDRESS.test(wallet) || !stock || !key) return null;
  const id = `${wallet.toLowerCase()}:${stock.address.toLowerCase()}`;
  const hit = cache.get(id);
  let data = hit && Date.now() - hit.at < TTL_MS ? hit.data : undefined;
  if (data === undefined) {
    try {
      data = await load(wallet.toLowerCase() as Address, stock, key);
    } catch {
      return null; // a failed read is tried again next time, not remembered as "no card"
    }
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(id, { at: Date.now(), data });
  }
  return data;
}

async function load(wallet: Address, stock: NonNullable<ReturnType<typeof getTokenizedStockBySymbol>>, key: string): Promise<ProfitCardData | null> {
  const token = stock.address.toLowerCase();
  const [held, basis, pairs] = await Promise.all([
    createPublicOnlyBaseClient().readContract({ address: stock.address, abi: erc20Abi, functionName: "balanceOf", args: [wallet] }),
    loadCostBasis(wallet, alchemyDeps(alchemyRpcForKey(key))),
    fetchDexScreenerBatch([token]),
  ]);
  if (!basis.complete) return null;
  const pair = pickBestPair((pairs.get(token) ?? []).filter((p) => p.baseToken?.address?.toLowerCase() === token));
  const market = summarizePair(token, pair);
  if ((market.liquidityUsd ?? 0) < MIN_CARD_LIQUIDITY_USD || !market.priceUsd) return null;
  const result = holdingResult(basis.positions[token], Number(formatUnits(held, stock.decimals)), market.priceUsd);
  // Only a holding whose purchase price is fully known: a part-known cost would picture a made-up percentage.
  if (!result || result.partial || !Number.isFinite(result.gainPct)) return null;
  return { address: token, symbol: stock.symbol, ticker: stock.underlyingTicker, name: stock.name, gainPct: result.gainPct, asOf: new Date() };
}
