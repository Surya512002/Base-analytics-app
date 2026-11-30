/**
 * Tokenized Stock NAV Tracker Engine
 * Compares 24/5 official Oracle NAV against 24/7 Base DEX AMM prices.
 * Provides market hours detection and custody/attestation links.
 * Zero mock numbers — displays "Unavailable" if data is missing.
 */
import { marketState, type Session } from "@/limit-orders/shared/marketCalendar";

export interface StockNavComparison {
  symbol: string;
  name: string;
  contractAddress: string;
  dexPriceUsd: number | null;
  oracleNavUsd: number | null;
  spreadUsd: number | null;
  spreadPct: number | null;
  status: "par" | "premium" | "discount" | "unavailable";
  statusLabel: string;
  isMarketOpen: boolean;
  marketHoursNote: string;
  attestationUrl: string;
  explorerUrl: string;
}

const STATUS: Record<Session, [string, string]> = {
  regular: ["Market Open (Regular Hours)", "Closes 4:00 PM ET"],
  pre: ["Pre-market (US stocks)", "Regular hours start 9:30 AM ET"],
  after: ["After Hours (US stocks)", "Next regular session 9:30 AM ET"],
  overnight: ["Overnight Session (US stocks, thin trading)", "Next regular session 9:30 AM ET"],
  closed: ["Market Closed (After Hours)", "Opens Next Session 9:30 AM ET"],
};

/**
 * Where the US stock market is now (NYSE Arca / Nasdaq sessions, Eastern time, with holidays and early
 * closes). `isOpen` means regular hours only.
 */
export function getEquityMarketStatus(now: Date = new Date()): {
  isOpen: boolean;
  session: Session;
  statusText: string;
  nextSessionText: string;
} {
  const s = marketState(now);
  let [statusText, nextSessionText] = STATUS[s.session];
  if (s.closed === "weekend") [statusText, nextSessionText] = ["Market Closed (Weekend)", "Opens next trading day, 9:30 AM ET"];
  if (s.closed === "holiday") statusText = "Market Closed (Holiday)";
  if (s.session === "regular" && s.early) nextSessionText = "Closes early, 1:00 PM ET";
  return { isOpen: s.session === "regular", session: s.session, statusText, nextSessionText };
}

/**
 * Computes the NAV vs DEX AMM price spread.
 */
export function computeNavSpread(params: {
  symbol: string;
  name: string;
  contractAddress: string;
  dexPriceUsd: number | null;
  oracleNavUsd: number | null;
  now?: Date;
}): StockNavComparison {
  const { symbol, name, contractAddress, dexPriceUsd, oracleNavUsd, now = new Date() } = params;
  const marketStatus = getEquityMarketStatus(now);

  const explorerUrl = `https://basescan.org/token/${contractAddress}`;
  const attestationUrl = "https://backed.fi/legal/attestations";

  if (dexPriceUsd === null || oracleNavUsd === null || oracleNavUsd <= 0 || dexPriceUsd <= 0) {
    return {
      symbol,
      name,
      contractAddress,
      dexPriceUsd,
      oracleNavUsd,
      spreadUsd: null,
      spreadPct: null,
      status: "unavailable",
      statusLabel: "Unavailable",
      isMarketOpen: marketStatus.isOpen,
      marketHoursNote: marketStatus.statusText,
      attestationUrl,
      explorerUrl,
    };
  }

  const spreadUsd = Number((dexPriceUsd - oracleNavUsd).toFixed(4));
  const spreadPct = Number((((dexPriceUsd - oracleNavUsd) / oracleNavUsd) * 100).toFixed(2));

  let status: StockNavComparison["status"] = "par";
  let statusLabel = "Par (<= 0.5% Spread)";

  if (spreadPct > 0.5) {
    status = "premium";
    statusLabel = `Trading at +${spreadPct}% Premium`;
  } else if (spreadPct < -0.5) {
    status = "discount";
    statusLabel = `Trading at ${spreadPct}% Discount`;
  }

  return {
    symbol,
    name,
    contractAddress,
    dexPriceUsd,
    oracleNavUsd,
    spreadUsd,
    spreadPct,
    status,
    statusLabel,
    isMarketOpen: marketStatus.isOpen,
    marketHoursNote: `${marketStatus.statusText} · ${marketStatus.nextSessionText}`,
    attestationUrl,
    explorerUrl,
  };
}
