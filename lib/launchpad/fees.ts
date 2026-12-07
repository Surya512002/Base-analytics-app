import {
  LAUNCHPAD_PLATFORM_FEE_BPS,
  LAUNCHPAD_LAUNCHED_FEE_BPS,
  LAUNCHPAD_TRADING_FEE_BPS,
  getPlatformFeeBps,
  formatPlatformFeeLabel,
} from "@/lib/constants/launchpad";
import {
  splitPlatformFee,
  feeShareLabels,
  FEE_SHARE_CREATOR_BPS,
  FEE_SHARE_PLATFORM_BPS,
  FEE_SHARE_REFERRER_BPS,
} from "@/lib/launchpad/fee-split";

export {
  LAUNCHPAD_PLATFORM_FEE_BPS,
  LAUNCHPAD_LAUNCHED_FEE_BPS,
  LAUNCHPAD_TRADING_FEE_BPS,
  getPlatformFeeBps,
  formatPlatformFeeLabel,
  splitPlatformFee,
  feeShareLabels,
  FEE_SHARE_CREATOR_BPS,
  FEE_SHARE_PLATFORM_BPS,
  FEE_SHARE_REFERRER_BPS,
};

export function computePlatformFee(
  amount: bigint,
  bps = LAUNCHPAD_PLATFORM_FEE_BPS
): bigint {
  if (bps <= 0 || amount <= BigInt(0)) return BigInt(0);
  return (amount * BigInt(bps)) / BigInt(10000);
}

export function splitGrossAmount(
  gross: bigint,
  bps = LAUNCHPAD_PLATFORM_FEE_BPS
): { net: bigint; fee: bigint } {
  const fee = computePlatformFee(gross, bps);
  return { net: gross - fee, fee };
}
