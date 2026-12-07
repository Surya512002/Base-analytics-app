import { APP_URL_WEB } from "@/lib/constants/env";
import { warpcast } from "@/lib/utils/share";

export function buildRedeemPageUrl(cardId?: string): string {
  if (!cardId?.trim()) return `${APP_URL_WEB}/redeem`;
  return `${APP_URL_WEB}/redeem?card=${encodeURIComponent(cardId.trim())}`;
}

export function buildRedeemFarcasterUrl(cardId?: string): string {
  const url = buildRedeemPageUrl(cardId);
  const text = cardId
    ? `🎁 I got a Base Voucher gift card!\n\nRedeem Card ID ${cardId} on Base — ETH or USDC.`
    : `🎁 Redeem your Base Voucher gift card on Base!\n\nCrypto gift cards — fully onchain.`;
  return warpcast(text, url);
}
