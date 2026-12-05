import { getTokenizedStockByAddress, type TokenizedStockEntry } from "@/lib/stocks/tokenized-stocks-registry";
import type { DiscoveryProtocol, NormalizedMarket } from "./types";

export const round2 = (n: number) => Math.round(n * 100) / 100;
export const rate = (n: number) => `${round2(n)}%`;

/** The official stock behind an address, or null. Never matched by name or ticker. */
export const stockAt = (address: unknown) => (typeof address === "string" && /^0x[0-9a-fA-F]{40}$/.test(address) ? getTokenizedStockByAddress(address) : null);

const asset = (s: TokenizedStockEntry) => ({ symbol: s.symbol, name: s.name, address: s.address, decimals: s.decimals, isStock: true, logo: s.logo });

/**
 * A venue the app links out to and never deposits into: no contract address, nothing to approve.
 * `lend` = the stock itself goes in; `pool` = a liquidity position that includes the stock.
 */
export function externalMarket(x: {
  protocol: DiscoveryProtocol;
  protocolLabel: string;
  id: string;
  stock: TokenizedStockEntry;
  kind: "lend" | "pool";
  poolSymbol?: string;
  apy: number;
  tvlUsd: number;
  note: string;
  link: string;
  strategy?: boolean;
  sharedDepth?: string;
  average?: NormalizedMarket["average"];
}): NormalizedMarket {
  const stock = asset(x.stock);
  const pool = x.kind === "pool";
  return {
    protocol: x.protocol,
    protocolLabel: x.protocolLabel,
    marketId: x.id,
    type: pool ? "stake" : "lend",
    supplyAsset: pool ? { ...stock, symbol: x.poolSymbol ?? `${stock.symbol} pool` } : stock,
    ...(pool ? { collateralAsset: stock } : {}),
    supplyApy: round2(x.apy),
    maxLtv: 0,
    liquidityUsd: 0,
    tvlUsd: Math.round(x.tvlUsd),
    utilization: 0,
    oracle: { name: x.protocolLabel, isVerified: true, type: "composite" },
    canSupply: false,
    canBorrow: false,
    canUseAsCollateral: false,
    externalOnly: true,
    strategy: x.strategy,
    sharedDepth: x.sharedDepth,
    note: x.note,
    average: x.average,
    riskFlags: [],
    sourceLink: x.link,
    lastUpdated: new Date().toISOString(),
    status: "active",
  };
}
