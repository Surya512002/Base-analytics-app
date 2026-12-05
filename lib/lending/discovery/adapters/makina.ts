import type { DiscoveryAdapter, NormalizedMarket } from "../types";
import { llamaBasePools, type LlamaPool } from "../feeds";
import { externalMarket, rate, stockAt } from "../external-market";

/** Dialectic's per-stock strategies on Makina. Rates and sizes from DefiLlama. */
export function parseMakinaPools(pools: LlamaPool[]): NormalizedMarket[] {
  return pools.flatMap((p) => {
    const stock = p.project === "makina" && p.tokens.length === 1 ? stockAt(p.tokens[0]) : null;
    if (!stock || !(p.tvlUsd > 0)) return [];
    return [externalMarket({
      protocol: "makina",
      protocolLabel: "Makina",
      id: `makina-${p.id}`,
      stock,
      kind: "lend",
      strategy: true,
      apy: p.apyBase + p.apyReward,
      average: p.average,
      tvlUsd: p.tvlUsd,
      note: `Dialectic Yielding ${stock.symbol}: a managed strategy that can borrow against your stock. ${rate(p.apyBase)} from the strategy + ${rate(p.apyReward)} rewards. It can lose money; withdrawals may take time.`,
      link: `https://makina.finance/strategy/y${stock.symbol}`,
    })];
  });
}

export const makinaAdapter: DiscoveryAdapter = {
  protocol: "makina",
  protocolLabel: "Makina",
  async discoverMarkets(chainId) {
    return chainId === 8453 ? parseMakinaPools(await llamaBasePools()) : [];
  },
};
