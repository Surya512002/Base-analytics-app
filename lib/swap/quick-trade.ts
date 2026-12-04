import type { SwapCounter } from "@/components/launchpad/TokenPickerDialog";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";

/** One-tap pay amounts when paying with a dollar token. */
export const QUICK_USD_AMOUNTS = ["5", "20", "50", "100"];

export const USDC_PAY: SwapCounter = { kind: "token", address: USDC_BASE, symbol: "USDC", name: "USD Coin", decimals: 6, isVerified: true, isUnverified: false };

/** By address, never by symbol: any token can name itself like a stock. */
export function isListedStock(counter: SwapCounter | null | undefined): boolean {
  return counter?.kind === "token" && Boolean(getTokenizedStockByAddress(counter.address));
}

/** What a trade ticket should pay with when buying `target`: dollars for a stock, otherwise the card's own default. */
export function buyPayWith(target: SwapCounter | null | undefined): SwapCounter | null {
  return isListedStock(target) ? USDC_PAY : null;
}

/** "Buy $20 of NVDAc" / "Sell NVDAc" for stock trades; null leaves the usual swap wording. */
export function stockTradeLabel(t: { fromSymbol: string; toSymbol: string; amount: number; payIsDollar: boolean; fromIsStock: boolean; toIsStock: boolean }): string | null {
  if (t.fromIsStock === t.toIsStock) return null;
  if (t.fromIsStock) return `Sell ${t.fromSymbol}`;
  return t.payIsDollar && t.amount > 0 ? `Buy $${t.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} of ${t.toSymbol}` : `Buy ${t.toSymbol}`;
}
