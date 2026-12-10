/** One sale of several tokenized stocks for USDC: the calls that go into a single batch. Pure. */
import type { Address } from "viem";
import type { SwapQuoteResponse } from "@/lib/api/launchpad-client";
import { splitGrossAmount, LAUNCHPAD_TRADING_FEE_BPS } from "@/lib/launchpad/fees";
import { isTrustedSwapTarget } from "@/lib/launchpad/router-guard";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { encodeB20ApproveCalldata, encodeErc20TransferCalldata } from "@/lib/b20/encode";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { splitInviteFee, validInviter } from "@/lib/referral/stock-invite";
import { buildContractCall, type ContractCall } from "@/lib/utils/tx";
import { encodeTokenBuy } from "@/lib/swap/basket-buy";

/** `amount`: how much of the stock to sell, in its base units (the fee comes out of it). */
export type SellLeg = { symbol: string; token: Address; amount: bigint; quote: SwapQuoteResponse };

export type SellPlan = { ok: true; calls: ContractCall[]; minUsdc: bigint } | { ok: false; error: string };

/** Key for `allowances`: the stock and the router it is approved to, in lower case. */
export const allowanceKey = (token: string, router: string) => `${token.toLowerCase()}:${router.toLowerCase()}`;

/**
 * Per stock: [approval to its router, swap to USDC paid to the seller, fee in the stock]. Only direct exchange
 * routes; every approval and call goes to a known router and every swap pays the seller. The fee is the same
 * 0.1% (and invite split) as a single sale.
 */
export function buildBasketSellCalls(seller: Address, legs: SellLeg[], allowances: Map<string, bigint> = new Map(), inviter: string | null = null): SellPlan {
  if (legs.length < 1) return { ok: false, error: "Pick at least one stock." };
  const calls: ContractCall[] = [];
  let minUsdc = BigInt(0);
  const to = validInviter(inviter, seller);
  for (const leg of legs) {
    const { quote } = leg;
    const router = quote.router as Address | undefined;
    if (!quote.hasLiquidity || !router) return { ok: false, error: `No route for ${leg.symbol} right now.` };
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
    calls.push(buildContractCall(router, encodeTokenBuy(quote, { tokenIn: leg.token, tokenOut: USDC_BASE as Address, recipient: seller, amountIn: split.net })));
    if (split.fee > BigInt(0) && seller.toLowerCase() !== LAUNCHPAD_TREASURY.toLowerCase()) {
      const fee = to ? splitInviteFee(split.fee) : { treasury: split.fee, inviter: BigInt(0) };
      calls.push(buildContractCall(leg.token, encodeErc20TransferCalldata(LAUNCHPAD_TREASURY, fee.treasury)));
      if (to && fee.inviter > BigInt(0)) calls.push(buildContractCall(leg.token, encodeErc20TransferCalldata(to, fee.inviter)));
    }
    minUsdc += BigInt(quote.amountOutMinimum);
  }
  return { ok: true, calls, minUsdc };
}
