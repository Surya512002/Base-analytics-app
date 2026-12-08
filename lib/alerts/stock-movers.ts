/** A stock's move over 24 hours counts as news from this size up. */
export const MOVER_MIN_PCT = 3;

export type Mover = { token: string; ticker: string; changePct: number };

/** Stocks that moved enough, in a pool deep enough for the price to mean something. */
export function pickMovers(
  stocks: Array<{ token: string; ticker: string }>,
  markets: Record<string, { priceChange24h: number | null; liquidityUsd: number | null } | undefined>,
  minLiquidityUsd: number
): Mover[] {
  return stocks.flatMap(({ token, ticker }) => {
    const m = markets[token.toLowerCase()];
    const changePct = m?.priceChange24h;
    if (changePct == null || !Number.isFinite(changePct) || Math.abs(changePct) < MOVER_MIN_PCT || (m?.liquidityUsd ?? 0) < minLiquidityUsd) return [];
    return [{ token: token.toLowerCase(), ticker, changePct }];
  });
}

/**
 * One message per wallet: the biggest mover it holds. Wallets with the same mover are grouped, so
 * each group is one send. `held` maps a wallet to the tokens it has a balance of.
 */
export function groupByTopMover(movers: Mover[], held: Map<string, Set<string>>): Map<string, { mover: Mover; wallets: string[] }> {
  const groups = new Map<string, { mover: Mover; wallets: string[] }>();
  for (const [wallet, tokens] of held) {
    const top = movers.filter((m) => tokens.has(m.token)).sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct))[0];
    if (!top) continue;
    const g = groups.get(top.token) ?? { mover: top, wallets: [] };
    g.wallets.push(wallet);
    groups.set(top.token, g);
  }
  return groups;
}

export const moverMessage = (m: Mover) => {
  const pct = `${m.changePct >= 0 ? "+" : "−"}${Math.abs(m.changePct).toFixed(1)}%`;
  return {
    title: `${m.ticker} ${pct} today`,
    message: `${m.ticker}, which you hold, moved ${pct} in the last 24 hours on Base. Tap to see your stocks. Not advice.`,
  };
};
