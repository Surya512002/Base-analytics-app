import { erc20Abi, formatUnits, type Address } from "viem";
import { alchemyRpcForKey, getAlchemyKey } from "@/lib/constants/env";
import { fetchDexScreenerBatch, pickBestPair, summarizePair } from "@/lib/launchpad/dexscreener";
import { alchemyDeps } from "@/lib/plans/history-server";
import { holdingResult } from "@/lib/stocks/cost-basis";
import { loadCostBasis } from "@/lib/stocks/cost-basis-server";
import { getTokenizedStockByAddress, getTokenizedStockBySymbol } from "@/lib/stocks/tokenized-stocks-registry";
import { createPublicOnlyBaseClient } from "@/lib/utils/base-rpc";
import { MIN_CARD_LIQUIDITY_USD } from "./token-card-data";

export type ProfitCardData = {
  /** holding: open gain on one stock; sale: the result of one sale; portfolio: every stock held, together. */
  kind: "holding" | "sale" | "portfolio";
  /** Stocks the portfolio card covers (1 for the others). */
  count: number;
  address: string;
  symbol: string;
  ticker: string;
  name: string;
  /** Percent only: the link can't prove who shared it, so dollars would show anyone's holding size. */
  gainPct: number;
  asOf: Date;
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX = /^0x[0-9a-fA-F]{64}$/;
/** The symbol a portfolio card link uses instead of a stock. */
export const ALL_STOCKS = "all";
const TTL_MS = 5 * 60_000;
const CACHE_MAX = 300;
const cache = new Map<string, { at: number; data: ProfitCardData | null }>();

/**
 * A wallet's profit or loss on one stock it holds, worked out here from its own purchases on Base and the
 * live pool price. Nothing comes from the link, so nobody can make the app picture a gain that isn't real.
 * Null when the stock isn't held, its purchase price isn't known, or the pool is too thin to price it.
 */
export async function profitCardData(wallet: string, symbol: string, tx = ""): Promise<ProfitCardData | null> {
  const all = symbol === ALL_STOCKS;
  const stock = all ? null : getTokenizedStockBySymbol(symbol);
  const key = getAlchemyKey();
  if (!ADDRESS.test(wallet) || (!all && !stock) || (tx && (all || !TX.test(tx))) || !key) return null;
  const id = `${wallet.toLowerCase()}:${stock?.address.toLowerCase() ?? ALL_STOCKS}:${tx.toLowerCase()}`;
  const hit = cache.get(id);
  let data = hit && Date.now() - hit.at < TTL_MS ? hit.data : undefined;
  if (data === undefined) {
    try {
      const w = wallet.toLowerCase() as Address;
      data = !stock ? await loadPortfolio(w, key) : tx ? await loadSale(w, stock, tx.toLowerCase(), key) : await load(w, stock, key);
    } catch {
      return null; // a failed read is tried again next time, not remembered as "no card"
    }
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(id, { at: Date.now(), data });
  }
  return data;
}

type Stock = NonNullable<ReturnType<typeof getTokenizedStockBySymbol>>;

const priced = async (tokens: string[]) => {
  const pairs = await fetchDexScreenerBatch(tokens);
  return new Map(
    tokens.map((t) => {
      const m = summarizePair(t, pickBestPair((pairs.get(t) ?? []).filter((p) => p.baseToken?.address?.toLowerCase() === t)));
      return [t, (m.liquidityUsd ?? 0) >= MIN_CARD_LIQUIDITY_USD && m.priceUsd ? m.priceUsd : null] as const;
    })
  );
};

const card = (kind: ProfitCardData["kind"], stock: Stock, gainPct: number): ProfitCardData => ({
  kind,
  count: 1,
  address: stock.address.toLowerCase(),
  symbol: stock.symbol,
  ticker: stock.underlyingTicker,
  name: stock.name,
  gainPct,
  asOf: new Date(),
});

/** One sale by this wallet, priced in USDC, with the cost of everything sold known. */
async function loadSale(wallet: Address, stock: Stock, tx: string, key: string): Promise<ProfitCardData | null> {
  const basis = await loadCostBasis(wallet, alchemyDeps(alchemyRpcForKey(key)));
  const sale = basis.positions[stock.address.toLowerCase()]?.trades.find((t) => t.hash.toLowerCase() === tx && t.side === "sell");
  if (!sale || sale.gainUsd == null || sale.usd == null || !(sale.usd - sale.gainUsd > 0)) return null;
  return card("sale", stock, (sale.gainUsd / (sale.usd - sale.gainUsd)) * 100);
}

/** Every stock held, together. Only when the purchase price of each one is fully known: one unknown would skew the total. */
async function loadPortfolio(wallet: Address, key: string): Promise<ProfitCardData | null> {
  const basis = await loadCostBasis(wallet, alchemyDeps(alchemyRpcForKey(key)));
  if (!basis.complete) return null;
  const stocks = Object.keys(basis.positions)
    .map((t) => getTokenizedStockByAddress(t))
    .filter((s): s is NonNullable<ReturnType<typeof getTokenizedStockByAddress>> => Boolean(s));
  if (stocks.length === 0) return null;
  const [balances, prices] = await Promise.all([
    createPublicOnlyBaseClient().multicall({
      contracts: stocks.map((s) => ({ address: s.address, abi: erc20Abi, functionName: "balanceOf" as const, args: [wallet] as const })),
      allowFailure: true,
    }),
    priced(stocks.map((s) => s.address.toLowerCase())),
  ]);
  let cost = 0;
  let gain = 0;
  let count = 0;
  for (const [i, s] of stocks.entries()) {
    const b = balances[i]!;
    if (b.status !== "success") return null;
    const qty = Number(formatUnits(b.result as bigint, s.decimals));
    if (!(qty > 0)) continue;
    const r = holdingResult(basis.positions[s.address.toLowerCase()], qty, prices.get(s.address.toLowerCase()) ?? null);
    if (!r || r.partial) return null;
    cost += r.qty * r.avgPaidUsd;
    gain += r.gainUsd;
    count += 1;
  }
  if (count === 0 || !(cost > 0)) return null;
  return { kind: "portfolio", count, address: "", symbol: ALL_STOCKS, ticker: "stocks", name: "", gainPct: (gain / cost) * 100, asOf: new Date() };
}

async function load(wallet: Address, stock: Stock, key: string): Promise<ProfitCardData | null> {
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
  return card("holding", stock, result.gainPct);
}
