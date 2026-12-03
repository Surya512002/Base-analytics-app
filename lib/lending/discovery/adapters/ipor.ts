import type { DiscoveryAdapter, NormalizedMarket } from "../types";
import { merklRewards, readJson, type MerklReward } from "../feeds";
import { externalMarket, rate, stockAt } from "../external-market";

const MIN_TVL_USD = 10_000;

/** IPOR Fusion vaults that take a stock, from IPOR's own API; Merkl supplies the separate reward rate. */
export function parseIporVaults(vaults: any[], rewards: MerklReward[]): NormalizedMarket[] {
  return vaults.flatMap((v) => {
    const stock = v.chainId === 8453 ? stockAt(v.assetAddress) : null;
    const base = v.netApy == null ? NaN : Number(v.netApy);
    const tvl = Number(v.tvl) || 0;
    if (!stock || tvl < MIN_TVL_USD || !Number.isFinite(base) || Math.abs(base) > 1000) return [];
    const address = String(v.address).toLowerCase();
    const reward = rewards.filter((r) => r.identifier === address).reduce((s, r) => s + r.apr, 0);
    return [externalMarket({
      protocol: "ipor",
      protocolLabel: "IPOR Fusion",
      id: `ipor-${address}`,
      stock,
      kind: "lend",
      strategy: true,
      apy: base + reward,
      tvlUsd: tvl,
      note: `${v.name}: borrows USDC against your stock and puts it to work. ${rate(base)} from the vault + ${rate(reward)} rewards (Merkl). It can lose money or be liquidated.`,
      link: `https://app.ipor.io/fusion/base/${address}`,
    })];
  });
}

export const iporAdapter: DiscoveryAdapter = {
  protocol: "ipor",
  protocolLabel: "IPOR Fusion",
  async discoverMarkets(chainId) {
    if (chainId !== 8453) return [];
    const [vaults, rewards] = await Promise.all([
      readJson("https://api.ipor.io/fusion/vaults", (json) => {
        if (!Array.isArray(json?.vaults)) throw new Error("IPOR reply had no vaults");
        return json.vaults
          .filter((v: any) => v.chainId === 8453)
          .map(({ history, ...v }: any) => ({ ...v, tvl: v.tvl ?? history?.at(-1)?.tvl }));
      }),
      merklRewards("ipor"),
    ]);
    return parseIporVaults(vaults, rewards);
  },
};
