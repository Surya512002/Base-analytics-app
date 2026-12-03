import { describe, expect, it } from "vitest";
import { parseSuperformVaults } from "@/lib/lending/discovery/adapters/superform";
import { parseIporVaults } from "@/lib/lending/discovery/adapters/ipor";
import { parseMakinaPools } from "@/lib/lending/discovery/adapters/makina";
import { parseDexPools } from "@/lib/lending/discovery/adapters/dex-pools";
import { parsePendleMarkets } from "@/lib/lending/discovery/adapters/pendle";
import { parseZyfaiRewards } from "@/lib/lending/discovery/adapters/zyfai";
import { classifyStockMarket, groupMarketsByStock, topLendingMarket } from "@/lib/lending/stock-market-groups";
import { deriveStockMarketOptions } from "@/lib/lending/market-classifier";
import { getBaseStockBySymbol } from "@/lib/stocks/base-stocks";
import { isTrustedSpender } from "@/lib/security/trusted-spenders";

const NVDA = "0xb20000000000000000000078ee7ce2fe4908108c";
const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const FAKE = "0x1111111111111111111111111111111111111111";

const sf = (over: object) => ({
  address: FAKE,
  symbol: "superNVDA",
  asset_ids: [`8453_${NVDA}`],
  availability: "available",
  visibility: "listed",
  stats_basic: { apy_snapshot_week: 4, reward_rate: 11, tvl_total: 600_000 },
  ...over,
});

describe("linked-out stock venues", () => {
  const [superform] = parseSuperformVaults({ supervaults: [sf({})] });

  it("adds base and reward rates, and never offers an in-app deposit", () => {
    expect(superform).toMatchObject({ supplyApy: 15, tvlUsd: 600_000, externalOnly: true, strategy: true, canSupply: false });
    expect(superform!.contractAddress).toBeUndefined();
    expect(classifyStockMarket(superform!)).toBe("lend");
  });

  it("drops hidden, unreadable and non-stock vaults", () => {
    const bad = [
      sf({ visibility: "hidden" }),
      sf({ asset_ids: [`8453_${USDC}`] }),
      sf({ stats_basic: { tvl_total: 5000 } }),
      sf({ stats_basic: { apy_snapshot_week: -1_000_000, tvl_total: 5000 } }),
    ];
    expect(parseSuperformVaults({ supervaults: bad })).toEqual([]);
    expect(() => parseSuperformVaults({})).toThrow();
  });

  it("matches IPOR vaults by stock contract and adds only that vault's Merkl reward", () => {
    const vault = { chainId: 8453, address: FAKE, name: "Nvidia Carry Trade", assetAddress: NVDA, netApy: "2", tvl: "50000" };
    const rewards = [
      { identifier: FAKE, type: "", apr: 5, tvlUsd: 1, tokens: [] },
      { identifier: USDC, type: "", apr: 99, tvlUsd: 1, tokens: [] },
    ];
    expect(parseIporVaults([vault, { ...vault, tvl: "100" }, { ...vault, netApy: null }], rewards).map((m) => m.supplyApy)).toEqual([7]);
  });

  it("reads Makina, DEX, Pendle and Zyfai entries", () => {
    const pool = { id: "p", project: "makina", apyBase: 5, apyReward: 10, tvlUsd: 50_000, tokens: [NVDA] };
    expect(parseMakinaPools([pool])[0]!.supplyApy).toBe(15);
    const dex = { ...pool, project: "uniswap-v3", tokens: [USDC, NVDA] };
    const parsed = parseDexPools([dex, { ...dex, tokens: [FAKE, NVDA] }, { ...dex, tvlUsd: 100 }], "uniswap-v3", "uniswap_v3", "Uniswap v3", (a) => a);
    expect(parsed.map((m) => [m.supplyAsset.symbol, classifyStockMarket(m)])).toEqual([["NVDAc-USDC", "lp"]]);
    const pendle = { address: FAKE, isActive: true, expiry: "2027-01-07T00:00:00Z", aggregatedApy: 0.14, impliedApy: 0.02, liquidity: { usd: 1000 }, underlyingAsset: { address: "0xe551fd7c4cb9271ad16b763f40f581451388bcd5", symbol: "NVDAc-scaled18" } };
    expect(parsePendleMarkets([pendle], Date.parse("2026-12-03"))[0]!.supplyApy).toBe(14);
    expect(parsePendleMarkets([pendle], Date.parse("2027-02-01"))).toEqual([]);
    const zyfai = parseZyfaiRewards([{ identifier: "z", type: "", apr: 7.8, tvlUsd: 390_000, tokens: [NVDA, FAKE] }]);
    expect(zyfai).toHaveLength(1);
    expect(groupMarketsByStock(zyfai)[0]!.totalDepthUsd).toBe(0);
  });

  it("never headlines a strategy as plain lending or as the in-app best", () => {
    const [group] = groupMarketsByStock([superform!]);
    expect(topLendingMarket(group!.markets)).toBeUndefined();
    const summary = deriveStockMarketOptions(getBaseStockBySymbol("NVDAc")!, [superform!]);
    expect(summary.options).toHaveLength(1);
    expect(summary.bestOverallYieldOption).toBeNull();
  });

  it("allows approvals only for the reviewed new Beefy vaults", () => {
    expect(isTrustedSpender("0x0B0793fB37ceaCc5670CD6e1FCed0E2CB5b574fB")).toBe(true);
    expect(isTrustedSpender("0x3602fc35f1e754d5015b79fa71414ba5AF429FA6")).toBe(true);
    expect(isTrustedSpender("0xc441a2cc3a528b6312740448a70cc4d40f4d7bfc")).toBe(false);
  });
});
