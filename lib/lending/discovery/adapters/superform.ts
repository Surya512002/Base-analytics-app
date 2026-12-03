import type { DiscoveryAdapter, NormalizedMarket } from "../types";
import { readJson } from "../feeds";
import { externalMarket, rate, stockAt } from "../external-market";

/**
 * Superform stock SuperVaults on Base, from Superform's own API. Linked out: deposits are instant but
 * withdrawals are requested and then fulfilled by a keeper, a flow this app does not run.
 */
export function parseSuperformVaults(json: any): NormalizedMarket[] {
  if (!Array.isArray(json?.supervaults)) throw new Error("Superform reply had no vaults");
  return json.supervaults.flatMap((v: any) => {
    const stock = stockAt(String(v.asset_ids?.[0] ?? "").split("_")[1]);
    const base = Number(v.stats_basic?.apy_snapshot_week);
    const reward = Number(v.stats_basic?.reward_rate) || 0;
    const tvl = Number(v.stats_basic?.tvl_total) || 0;
    const shown = v.availability === "available" && v.visibility !== "hidden";
    if (!stock || !shown || !(tvl > 0) || !Number.isFinite(base) || Math.abs(base) > 1000) return [];
    return [externalMarket({
      protocol: "superform",
      protocolLabel: "Superform",
      id: `superform-${String(v.address).toLowerCase()}`,
      stock,
      kind: "lend",
      strategy: true,
      apy: base + reward,
      tvlUsd: tvl,
      note: `SuperVault ${v.symbol}: a managed strategy that can borrow against your stock. ${rate(base)} from the vault (last week) + ${rate(reward)} rewards. Withdrawals are requested first, then paid out. Eligibility rules apply.`,
      link: `https://os.superform.xyz/supervaults/base/${String(v.address).toLowerCase()}`,
    })];
  });
}

export const superformAdapter: DiscoveryAdapter = {
  protocol: "superform",
  protocolLabel: "Superform",
  async discoverMarkets(chainId) {
    if (chainId !== 8453) return [];
    return readJson("https://persephone.superform.xyz/v1/supervaults?chain_id=8453", parseSuperformVaults);
  },
};
