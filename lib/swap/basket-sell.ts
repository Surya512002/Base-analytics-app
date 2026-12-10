/** One sale of several tokens for USDC or ETH: the calls that go into a single batch. Pure. */
import type { Address, Hex } from "viem";
import type { SwapQuoteResponse } from "@/lib/api/launchpad-client";
import { splitGrossAmount, LAUNCHPAD_TRADING_FEE_BPS } from "@/lib/launchpad/fees";
import { isTrustedSwapTarget } from "@/lib/launchpad/router-guard";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { encodeB20ApproveCalldata, encodeErc20TransferCalldata } from "@/lib/b20/encode";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { splitInviteFee, validInviter } from "@/lib/referral/stock-invite";
import { buildContractCall, type ContractCall } from "@/lib/utils/tx";
import { encodeTokenBuy } from "@/lib/swap/basket-buy";
import { encodeAerodromeSell } from "@/lib/launchpad/aerodrome";
import { encodeSlipstreamPathSwapToEth, encodeSlipstreamSell } from "@/lib/launchpad/slipstream";
import { encodeExactInputMultiHopToEth, encodeExactInputSingleToEth } from "@/lib/launchpad/uniswap";
import { WETH_BASE } from "@/lib/launchpad/uniswap";

/** What a sale pays out. ETH arrives as real ETH (the routers unwrap WETH in the same call). */
export type SellInto = "usdc" | "eth";
/**
 * Tokens per wallet confirmation for wallets that sign a batch (Coinbase Wallet, smart wallets). Coinbase Wallet
 * refused 5 tokens in one batch ("Error generating transaction") while 4 worked, and documents no limit.
 */
export const SELL_STEP_SIZE = 4;
/** Splits a sale into steps of at most SELL_STEP_SIZE, as even as possible (14 tokens: 4, 4, 3, 3). */
export function sellSteps<T>(legs: readonly T[], size = SELL_STEP_SIZE): T[][] {
  const count = Math.ceil(legs.length / size);
  const out: T[][] = [];
  for (let k = 0, i = 0; k < count; k++) {
    const len = Math.floor(legs.length / count) + (k < legs.length % count ? 1 : 0);
    out.push(legs.slice(i, i + len));
    i += len;
  }
  return out;
}
export const SELL_INTO_TOKEN: Record<SellInto, Address> = { usdc: USDC_BASE as Address, eth: WETH_BASE as Address };

/** Swap calldata selling `tokenIn` on the venue the quote chose, paying `recipient` in USDC or real ETH. */
export function encodeTokenSell(quote: SwapQuoteResponse, p: { tokenIn: Address; recipient: Address; amountIn: bigint; into: SellInto }): Hex {
  if (p.into === "usdc") return encodeTokenBuy(quote, { tokenIn: p.tokenIn, tokenOut: USDC_BASE as Address, recipient: p.recipient, amountIn: p.amountIn });
  const common = { tokenIn: p.tokenIn, recipient: p.recipient, amountIn: p.amountIn, amountOutMinimum: BigInt(quote.amountOutMinimum) };
  if (quote.dex === "aerodrome") return encodeAerodromeSell({ ...common, stable: quote.aerodromeStable ?? false, hops: quote.aerodromeHops?.map((h) => ({ from: h.from as Address, to: h.to as Address, stable: h.stable })) });
  if (quote.dex === "slipstream") {
    return quote.slipstreamPath
      ? encodeSlipstreamPathSwapToEth({ ...common, path: quote.slipstreamPath as Hex })
      : encodeSlipstreamSell({ ...common, tickSpacing: quote.slipstreamTickSpacing ?? 200 });
  }
  return quote.uniswapPath ? encodeExactInputMultiHopToEth({ ...common, path: quote.uniswapPath as Hex }) : encodeExactInputSingleToEth({ ...common, fee: quote.uniswapFeeTier ?? 3000 });
}

/** `amount`: how much of the stock to sell, in its base units (the fee comes out of it). */
export type SellLeg = { symbol: string; token: Address; amount: bigint; quote: SwapQuoteResponse };

/** `minOut`: the least the whole sale pays, in USDC (6 decimals) or ETH (wei). */
export type SellPlan = { ok: true; calls: ContractCall[]; minOut: bigint } | { ok: false; error: string };

/** Key for `allowances`: the stock and the router it is approved to, in lower case. */
export const allowanceKey = (token: string, router: string) => `${token.toLowerCase()}:${router.toLowerCase()}`;

/**
 * Per token: [approval to its router, swap to USDC or ETH paid to the seller, fee in the token]. Only direct exchange
 * routes; every approval and call goes to a known router and every swap pays the seller. The fee is the same
 * 0.1% (and invite split) as a single sale.
 */
export function buildBasketSellCalls(seller: Address, legs: SellLeg[], allowances: Map<string, bigint> = new Map(), inviter: string | null = null, into: SellInto = "usdc"): SellPlan {
  if (legs.length < 1) return { ok: false, error: "Pick at least one token." };
  if (new Set(legs.map((l) => l.token.toLowerCase())).size !== legs.length) return { ok: false, error: "A token is listed twice." };
  const calls: ContractCall[] = [];
  let minOut = BigInt(0);
  const to = validInviter(inviter, seller);
  for (const leg of legs) {
    const { quote } = leg;
    const router = quote.router as Address | undefined;
    if (!quote.hasLiquidity || !router) return { ok: false, error: `No route for ${leg.symbol} right now.` };
    if (leg.token.toLowerCase() === SELL_INTO_TOKEN[into].toLowerCase()) return { ok: false, error: `${leg.symbol} is already what you'd get.` };
    if (quote.dex === "aggregator" || quote.isLaunchedToken) return { ok: false, error: `${leg.symbol} can't be sold in one go right now.` };
    if (!isTrustedSwapTarget(router)) return { ok: false, error: `Unrecognised swap contract for ${leg.symbol}. Nothing was sent.` };
    const split = splitGrossAmount(leg.amount, LAUNCHPAD_TRADING_FEE_BPS);
    // The quote must be for exactly this amount, and must protect the seller with a minimum.
    if (leg.amount <= BigInt(0) || quote.amountIn !== split.net.toString() || !(BigInt(quote.amountOutMinimum || "0") > BigInt(0))) {
      return { ok: false, error: `The quote for ${leg.symbol} is out of date. Try again.` };
    }
    if ((allowances.get(allowanceKey(leg.token, router)) ?? BigInt(0)) < split.net) {
      calls.push(buildContractCall(leg.token, encodeB20ApproveCalldata(router, split.net)));
    }
    calls.push(buildContractCall(router, encodeTokenSell(quote, { tokenIn: leg.token, recipient: seller, amountIn: split.net, into })));
    if (split.fee > BigInt(0) && seller.toLowerCase() !== LAUNCHPAD_TREASURY.toLowerCase()) {
      const fee = to ? splitInviteFee(split.fee) : { treasury: split.fee, inviter: BigInt(0) };
      calls.push(buildContractCall(leg.token, encodeErc20TransferCalldata(LAUNCHPAD_TREASURY, fee.treasury)));
      if (to && fee.inviter > BigInt(0)) calls.push(buildContractCall(leg.token, encodeErc20TransferCalldata(to, fee.inviter)));
    }
    minOut += BigInt(quote.amountOutMinimum);
  }
  return { ok: true, calls, minOut };
}
