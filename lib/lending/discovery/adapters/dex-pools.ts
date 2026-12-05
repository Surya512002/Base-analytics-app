import type { DiscoveryAdapter, DiscoveryProtocol, NormalizedMarket } from "../types";
import { llamaBasePools, type LlamaPool } from "../feeds";
import { externalMarket, stockAt } from "../external-market";
import { USDC_BASE_ADDRESS, WETH_BASE_ADDRESS } from "@/lib/lending/constants";

const MIN_TVL_USD = 10_000;
const QUOTES: Record<string, string> = { [USDC_BASE_ADDRESS.toLowerCase()]: "USDC", [WETH_BASE_ADDRESS.toLowerCase()]: "WETH" };

/** Uniswap and PancakeSwap stock pools against USDC or WETH that paid fees over the last day. */
export function parseDexPools(pools: LlamaPool[], project: string, protocol: DiscoveryProtocol, label: string, link: (stock: string) => string): NormalizedMarket[] {
  return pools.flatMap((p) => {
    if (p.project !== project || p.tokens.length !== 2 || p.tvlUsd < MIN_TVL_USD || !(p.apyBase + p.apyReward > 0)) return [];
    const i = p.tokens.findIndex((a) => stockAt(a));
    const quote = i < 0 ? undefined : QUOTES[p.tokens[1 - i]!];
    if (!quote) return [];
    const stock = stockAt(p.tokens[i])!;
    return [externalMarket({
      protocol,
      protocolLabel: label,
      id: `${protocol}-${p.id}`,
      stock,
      kind: "pool",
      poolSymbol: `${stock.symbol}-${quote}`,
      apy: p.apyBase + p.apyReward,
      average: p.average,
      tvlUsd: p.tvlUsd,
      note: "Liquidity pool: the rate is one day of trading fees annualised and swings widely. You can end up with less than if you had just held the stock.",
      link: link(stock.address),
    })];
  });
}

const dexAdapter = (project: string, protocol: DiscoveryProtocol, label: string, link: (stock: string) => string): DiscoveryAdapter => ({
  protocol,
  protocolLabel: label,
  async discoverMarkets(chainId) {
    return chainId === 8453 ? parseDexPools(await llamaBasePools(), project, protocol, label, link) : [];
  },
});

const uniswap = (a: string) => `https://app.uniswap.org/explore/tokens/base/${a}`;
export const uniswapV3Adapter = dexAdapter("uniswap-v3", "uniswap_v3", "Uniswap v3", uniswap);
export const uniswapV4Adapter = dexAdapter("uniswap-v4", "uniswap_v4", "Uniswap v4", uniswap);
export const pancakeAdapter = dexAdapter("pancakeswap-amm-v3", "pancakeswap", "PancakeSwap", (a) => `https://pancakeswap.finance/info/v3/base/tokens/${a}`);
