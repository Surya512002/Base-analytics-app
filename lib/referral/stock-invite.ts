import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";

/** Share of the app fee on a stock trade that goes to whoever invited the trader (owner's choice, 2026-12-08). */
export const STOCK_INVITE_SHARE_BPS = 5000;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO = "0x0000000000000000000000000000000000000000";

/** The inviter to pay, or null: a real address that is not the trader, the treasury or zero. */
export function validInviter(inviter: string | null | undefined, trader: string | null | undefined): `0x${string}` | null {
  const a = inviter?.trim().toLowerCase();
  if (!a || !ADDRESS.test(a) || a === ZERO) return null;
  if (a === LAUNCHPAD_TREASURY.toLowerCase() || a === trader?.trim().toLowerCase()) return null;
  return a as `0x${string}`;
}

/** Inviter's part and the treasury's part of a fee; together they are exactly the fee. */
export function splitInviteFee(fee: bigint): { inviter: bigint; treasury: bigint } {
  const inviter = (fee * BigInt(STOCK_INVITE_SHARE_BPS)) / BigInt(10_000);
  return { inviter, treasury: fee - inviter };
}

/** Invite link that brings a friend in with this wallet as their inviter. */
export function stockInviteLink(origin: string, address: string): string {
  return `${origin.replace(/\/$/, "")}/?ref=${address.toLowerCase()}`;
}
