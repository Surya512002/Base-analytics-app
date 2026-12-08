import type { CostPosition, StockTrade } from "@/lib/stocks/cost-basis";

export type HistoryRow = StockTrade & { symbol: string; token: string };

export interface History {
  /** Newest first. */
  rows: HistoryRow[];
  /** Profit or loss of the sales whose cost is known. */
  realizedUsd: number;
  countedSales: number;
  /** Sales left out of the total because their cost isn't fully known. */
  uncountedSales: number;
}

export function tradeHistory(positions: Record<string, CostPosition>, symbolOf: (token: string) => string | undefined): History {
  const rows = Object.entries(positions)
    .flatMap(([token, p]) => {
      const symbol = symbolOf(token);
      return symbol ? p.trades.map((t) => ({ ...t, symbol, token })) : [];
    })
    .sort((a, b) => b.block - a.block);
  const sales = rows.filter((r) => r.side === "sell");
  const counted = sales.filter((r) => r.gainUsd != null);
  return { rows, realizedUsd: counted.reduce((a, r) => a + r.gainUsd!, 0), countedSales: counted.length, uncountedSales: sales.length - counted.length };
}

export const SIDE_LABEL: Record<StockTrade["side"], string> = { buy: "Bought", sell: "Sold", in: "Received", out: "Sent" };

/** Spreadsheet file of the rows. Unknown figures are left empty, never zero. */
export function historyCsv(rows: HistoryRow[]): string {
  const num = (n: number | null, d: number) => (n == null ? "" : n.toFixed(d));
  const lines = rows.map((r) =>
    [r.time ?? "", SIDE_LABEL[r.side], r.symbol, num(r.qty, 8), num(r.usd, 2), num(r.usd == null ? null : r.usd / r.qty, 4), num(r.gainUsd, 2), r.hash].join(",")
  );
  return ["Date (UTC),Type,Stock,Tokens,USDC,USDC per token,Profit or loss on sale (USDC),Transaction", ...lines].join("\r\n");
}
