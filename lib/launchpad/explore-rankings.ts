import type { GlobalActivityItem } from "@/lib/api/launchpad-market-client";
import type { TokenMarketSummary } from "@/lib/launchpad/dexscreener";
import type { LaunchedToken } from "@/lib/launchpad/types";
import { isAppLaunched, isB20ExploreToken } from "@/lib/launchpad/token-meta";
import { sortByMarketVolume, sortByPriceChange } from "@/lib/launchpad/merge-tokens";
import { isTradableListing } from "@/lib/launchpad/tradable";

const MIN_LIQ_SAFE = 5_000;
const MIN_LIQ_LOW = 1_000;

export type TokenSafetyLevel = "pooled" | "low" | "new" | "none";

export function tokenSafetyLevel(market?: TokenMarketSummary): TokenSafetyLevel {
  if (!market?.hasPool) return "none";
  const liq = market.liquidityUsd ?? 0;
  if (liq >= MIN_LIQ_SAFE) return "pooled";
  if (liq >= MIN_LIQ_LOW) return "low";
  return "new";
}

export function tokenSafetyLabel(level: TokenSafetyLevel): string {
  switch (level) {
    case "pooled":
      return "✓ Pooled";
    case "low":
      return "Low liq";
    case "new":
      return "New pool";
    default:
      return "No pool";
  }
}

/** Tokens with most swap/launch activity in the last hour. */
export function buildHotTokens(
  activities: GlobalActivityItem[],
  tokens: LaunchedToken[],
  markets: Record<string, TokenMarketSummary>,
  limit = 8
): LaunchedToken[] {
  const hourAgo = Date.now() - 60 * 60 * 1000;
  const counts = new Map<string, number>();
  for (const a of activities) {
    if (a.timestamp < hourAgo) continue;
    const addr = a.token.toLowerCase();
    counts.set(addr, (counts.get(addr) ?? 0) + 1);
  }

  const byAddr = new Map(tokens.map((t) => [t.address.toLowerCase(), t]));
  const scored: { token: LaunchedToken; score: number }[] = [];

  for (const [addr, token] of byAddr) {
    const recent = counts.get(addr) ?? 0;
    const vol = markets[addr]?.volume24h ?? 0;
    const score = recent * 2_000 + vol;
    if (score > 0) scored.push({ token, score });
  }

  scored.sort((a, b) => b.score - a.score);
  if (scored.length >= limit) return scored.slice(0, limit).map((s) => s.token);

  const trending = sortByMarketVolume(tokens, markets).filter(
    (t) => (markets[t.address.toLowerCase()]?.volume24h ?? 0) > 0
  );
  const seen = new Set(scored.map((s) => s.token.address.toLowerCase()));
  for (const t of trending) {
    if (scored.length >= limit) break;
    if (seen.has(t.address.toLowerCase())) continue;
    scored.push({ token: t, score: 0 });
    seen.add(t.address.toLowerCase());
  }
  return scored.slice(0, limit).map((s) => s.token);
}

/** Newest tokens registered on our launchpad (`source: launched`) only. */
export function buildRecentlyAppLaunched(
  tokens: LaunchedToken[],
  limit = 8
): LaunchedToken[] {
  return [...tokens]
    .filter(isAppLaunched)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, limit);
}

/** Top 24h gainers on Base — B20 and ecosystem tokens with live pools. */
export function buildBaseTopMovers(
  tokens: LaunchedToken[],
  markets: Record<string, TokenMarketSummary>,
  limit = 12
): LaunchedToken[] {
  const tradable = tokens.filter((t) => {
    if (!isTradableListing(t, markets)) return false;
    const m = markets[t.address.toLowerCase()];
    return (
      m?.priceChange24h != null &&
      (m.liquidityUsd ?? 0) >= MIN_LIQ_LOW &&
      (m.volume24h ?? 0) > 0
    );
  });

  const b20Movers = sortByPriceChange(
    tradable.filter(
      (t) =>
        isB20ExploreToken(t) &&
        (markets[t.address.toLowerCase()]?.priceChange24h ?? 0) > 0
    ),
    markets,
    "gainers"
  );

  const ecosystemMovers = sortByPriceChange(
    tradable.filter(
      (t) =>
        !isB20ExploreToken(t) &&
        (markets[t.address.toLowerCase()]?.priceChange24h ?? 0) > 0
    ),
    markets,
    "gainers"
  );

  const seen = new Set<string>();
  const out: LaunchedToken[] = [];

  /** Interleave B20 movers with broader Base movers — B20 first, then fill. */
  const b20Cap = Math.min(b20Movers.length, Math.ceil(limit * 0.45));
  for (const t of b20Movers.slice(0, b20Cap)) {
    const key = t.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }

  for (const t of ecosystemMovers) {
    if (out.length >= limit) break;
    const key = t.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }

  for (const t of b20Movers.slice(b20Cap)) {
    if (out.length >= limit) break;
    const key = t.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }

  if (out.length < limit) {
    const fillers = sortByPriceChange(
      tradable.filter((t) => !seen.has(t.address.toLowerCase())),
      markets,
      "gainers"
    );
    for (const t of fillers) {
      if (out.length >= limit) break;
      seen.add(t.address.toLowerCase());
      out.push(t);
    }
  }

  return out.slice(0, limit);
}
