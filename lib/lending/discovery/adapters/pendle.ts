import type { DiscoveryAdapter, NormalizedMarket } from "../types";
import { readJson } from "../feeds";
import { externalMarket, rate, stockAt } from "../external-market";
import { getTokenizedStockBySymbol } from "@/lib/stocks/tokenized-stocks-registry";

/**
 * Pendle takes stocks through wrapper tokens, so its underlying address is never the stock itself.
 * Each wrapper below was checked against Pendle's API on 2026-12-03; a new one stays hidden until added.
 */
const WRAPPERS: Record<string, string> = {
  "0xa84fd9a6c622044c4228cbc36574e10d4ed9795f": "GOOGLc",
  "0xe551fd7c4cb9271ad16b763f40f581451388bcd5": "NVDAc",
  "0xa4526dedb05efd6fbd889b6cd3d7e6a968afef4a": "NVDAc", // superNVDA
  "0x0db207f8c9a74fbda3299ee4f482322d0498f291": "TSLAc", // superTSLA
  "0x4face8a423fc7c99e10c0dfe92fbd9633aa863fd": "GOOGLc", // yGOOGLc (Makina)
};

export function parsePendleMarkets(items: any[], now = Date.now()): NormalizedMarket[] {
  return items.flatMap((m) => {
    const underlying = String(m.underlyingAsset?.address ?? "").toLowerCase();
    const wrapped = WRAPPERS[underlying];
    const stock = stockAt(underlying) ?? (wrapped ? getTokenizedStockBySymbol(wrapped) : null);
    const apy = Number(m.aggregatedApy) * 100;
    const tvl = Number(m.liquidity?.usd) || 0;
    const ends = Date.parse(m.expiry);
    if (!stock || m.isActive !== true || !(ends > now) || !Number.isFinite(apy) || !(tvl > 0)) return [];
    const token = String(m.underlyingAsset?.symbol ?? stock.symbol).replace(/-scaled18$/, "");
    const day = new Date(ends).toISOString().slice(0, 10);
    return [externalMarket({
      protocol: "pendle",
      protocolLabel: "Pendle",
      id: `pendle-${String(m.address).toLowerCase()}`,
      stock,
      kind: "pool",
      poolSymbol: `${token} LP · ${day}`,
      apy,
      tvlUsd: tvl,
      note: `Pendle liquidity pool on ${token}, ending ${day}. The rate includes fees and incentives; the fixed (PT) rate is ${rate(Number(m.impliedApy) * 100)}. Value can fall.`,
      link: `https://app.pendle.finance/trade/pools/${m.address}/zap/in?chain=base`,
    })];
  });
}

export const pendleAdapter: DiscoveryAdapter = {
  protocol: "pendle",
  protocolLabel: "Pendle",
  async discoverMarkets(chainId) {
    if (chainId !== 8453) return [];
    return parsePendleMarkets(
      await readJson("https://api-v2.pendle.finance/core/v1/8453/markets?limit=100", (json) => {
        if (!Array.isArray(json?.results)) throw new Error("Pendle reply had no markets");
        return json.results;
      })
    );
  },
};
