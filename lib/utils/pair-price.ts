/** The part of a DexScreener pair needed to price one token. */
export type PricedPair = {
  baseToken?: { address?: string };
  quoteToken?: { address?: string };
  priceUsd?: string;
  priceNative?: string;
  liquidity?: { usd?: number };
};

const same = (a: string | undefined, b: string) => (a ?? "").toLowerCase() === b.toLowerCase();
const deepest = <T extends PricedPair>(pairs: T[]) => [...pairs].sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];

/**
 * USD price of `token` from DexScreener pairs. A pair's `priceUsd` is the price of its BASE token, so a pair
 * where `token` is the quote (a token launched against a stock, say) says nothing about `token` itself:
 * using it showed a stock at another token's price. Pairs where `token` is the base come first; a pair where
 * it is the quote is converted with `priceNative`. null when there is no usable pair.
 */
export function tokenPriceUsd(pairs: readonly PricedPair[] | undefined, token: string): number | null {
  const all = pairs ?? [];
  const asBase = deepest(all.filter((p) => same(p.baseToken?.address, token)));
  const direct = Number(asBase?.priceUsd);
  if (asBase && Number.isFinite(direct) && direct > 0) return direct;
  const asQuote = deepest(all.filter((p) => same(p.quoteToken?.address, token)));
  const viaQuote = Number(asQuote?.priceUsd) / Number(asQuote?.priceNative);
  return asQuote && Number.isFinite(viaQuote) && viaQuote > 0 ? viaQuote : null;
}
