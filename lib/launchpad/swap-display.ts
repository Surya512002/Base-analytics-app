import { LAUNCHPAD_PLATFORM_FEE_BPS } from "@/lib/constants/launchpad";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { WETH_BASE } from "@/lib/launchpad/uniswap";

export function isUsdcAddress(address: string): boolean {
  return address.toLowerCase() === USDC_BASE.toLowerCase();
}

export function isWethAddress(address: string): boolean {
  return address.toLowerCase() === WETH_BASE.toLowerCase();
}

export function netAfterPlatformFee(gross: number, feeBps = LAUNCHPAD_PLATFORM_FEE_BPS): number {
  if (!Number.isFinite(gross) || gross <= 0) return 0;
  return gross * (1 - feeBps / 10000);
}

export function grossFromNet(net: number, feeBps = LAUNCHPAD_PLATFORM_FEE_BPS): number {
  const factor = 1 - feeBps / 10000;
  if (!Number.isFinite(net) || net <= 0 || factor <= 0) return 0;
  return net / factor;
}

/**
 * USD values for a swap, anchored on the counter asset (the ETH or USDC side).
 *
 * Every in-app swap pairs the page token against a counter asset we have a
 * reliable USD price for, so both sides are derived from that leg + the live
 * quote. This works for ANY page token instead of trusting a possibly-stale
 * DexScreener price for the token side.
 *
 * `counterUsd` is USD per unit of the counter asset: the live ETH price for
 * ETH/WETH routes, or 1 for USDC routes.
 *
 * - Buy  (counter in → token out): pay = gross value, receive = net value
 *   (post platform fee). The token you receive is worth ~the net you spent.
 * - Sell (token in → counter out): receive = counter out value, pay = grossed-up
 *   value (what the tokens were worth before the platform fee).
 *
 * Price impact/slippage beyond the fee is surfaced separately via priceImpact.
 */
export function computeSwapUsd(opts: {
  direction: "buy" | "sell";
  payAmount: number;
  quoteOut: number | null;
  counterUsd: number;
  /** The fee for this token (see getPlatformFeeBps). Defaults to the launched-token fee. */
  feeBps?: number;
}): { payUsd: number | null; receiveUsd: number | null } {
  const { direction, payAmount, quoteOut, counterUsd, feeBps } = opts;
  const validCounter = Number.isFinite(counterUsd) && counterUsd > 0;

  if (direction === "buy") {
    if (!Number.isFinite(payAmount) || payAmount <= 0 || !validCounter) {
      return { payUsd: null, receiveUsd: null };
    }
    const payUsd = payAmount * counterUsd;
    return { payUsd, receiveUsd: netAfterPlatformFee(payUsd, feeBps) };
  }

  const hasPay =
    Number.isFinite(payAmount) && payAmount > 0;
  const hasQuote =
    quoteOut != null && Number.isFinite(quoteOut) && quoteOut > 0;

  if (!validCounter || (!hasPay && !hasQuote)) {
    return { payUsd: null, receiveUsd: null };
  }

  const receiveUsd = hasQuote ? quoteOut * counterUsd : null;

  // Pay USD must track the token amount the user typed — not a stale quote on
  // the receive leg, which is what made MAX sell show dollars with an empty input.
  let payUsd: number | null = null;
  if (hasPay && hasQuote) {
    const impliedTokenUsd = (quoteOut * counterUsd) / netAfterPlatformFee(payAmount, feeBps);
    if (Number.isFinite(impliedTokenUsd) && impliedTokenUsd > 0) {
      payUsd = payAmount * impliedTokenUsd;
    }
  }
  if (payUsd == null && hasQuote) {
    payUsd = grossFromNet(receiveUsd!, feeBps);
  }

  const sanitizeUsd = (val: number | null): number | null => {
    if (val == null || !Number.isFinite(val) || val <= 0 || val > 1e15) return null;
    return val;
  };

  return { payUsd: sanitizeUsd(payUsd), receiveUsd: sanitizeUsd(receiveUsd) };
}

/**
 * Token unit price implied by the live quote (USD per 1 token), anchored on the
 * counter asset. Reliable for every token since it comes straight from the
 * executable route.
 */
export function impliedTokenPriceUsd(opts: {
  direction: "buy" | "sell";
  payAmount: number;
  quoteOut: number;
  counterUsd: number;
}): number | null {
  const { direction, payAmount, quoteOut, counterUsd } = opts;
  if (
    !Number.isFinite(payAmount) ||
    payAmount <= 0 ||
    !Number.isFinite(quoteOut) ||
    quoteOut <= 0 ||
    !Number.isFinite(counterUsd) ||
    counterUsd <= 0
  ) {
    return null;
  }
  if (direction === "buy") {
    const netSpentUsd = netAfterPlatformFee(payAmount) * counterUsd;
    return netSpentUsd / quoteOut;
  }
  const netTokens = netAfterPlatformFee(payAmount);
  if (netTokens <= 0) return null;
  return (quoteOut * counterUsd) / netTokens;
}
