import type { DiscoveryAdapter, NormalizedMarket } from "../types";
import { merklRewards, type MerklReward } from "../feeds";
import { externalMarket, stockAt } from "../external-market";

/** Zyfai pays USDC rewards for stocks held in its smart account: one campaign covering several stocks. */
export function parseZyfaiRewards(rewards: MerklReward[]): NormalizedMarket[] {
  return rewards.flatMap((r) => {
    const stocks = r.tokens.map(stockAt).filter((s) => s !== null);
    if (!(r.apr > 0) || !(r.tvlUsd > 0)) return [];
    return stocks.map((stock) =>
      externalMarket({
        protocol: "zyfai",
        protocolLabel: "Zyfai",
        id: `zyfai-${r.identifier}-${stock.symbol}`,
        stock,
        kind: "lend",
        strategy: true,
        apy: r.apr,
        tvlUsd: r.tvlUsd,
        sharedDepth: `${stocks.length} stocks share one campaign`,
        note: `Hold ${stock.symbol} in a Zyfai smart account to earn USDC rewards (via Merkl). The campaign can change or end at any time.`,
        link: "https://www.zyf.ai/",
      })
    );
  });
}

export const zyfaiAdapter: DiscoveryAdapter = {
  protocol: "zyfai",
  protocolLabel: "Zyfai",
  async discoverMarkets(chainId) {
    return chainId === 8453 ? parseZyfaiRewards(await merklRewards("zyfai")) : [];
  },
};
