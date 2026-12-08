import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import type { HistoryDeps } from "@/lib/plans/history-server";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";

/** One transfer as alchemy_getAssetTransfers returns it (only the fields used here). */
export type AssetTransfer = {
  hash: string;
  from: string;
  to: string;
  blockNum: string;
  asset: string | null;
  rawContract: { address: string | null; value: string | null; decimal: string | null };
  metadata?: { blockTimestamp?: string };
};

export type InvitePayment = { hash: string; from: string; symbol: string; token: string | null; amount: number; time: string | null };

/** The two halves of one invite fee land within this many blocks (a browser wallet signs them one by one). */
const SAME_TRADE_BLOCKS = 300;
const CATEGORIES = ["external", "internal", "erc20"];
const MAX_PAYERS = 40;

const big = (hex: string | null) => (hex ? BigInt(hex) : BigInt(0));
const tokenOf = (t: AssetTransfer) => t.rawContract.address?.toLowerCase() ?? null;
/** The fee is paid in ETH, USDC or the stock sold; anything else (airdrop spam sent to many wallets at once) is not a fee. */
const isFeeAsset = (token: string | null) => token === null || token === USDC_BASE.toLowerCase() || Boolean(getTokenizedStockByAddress(token));

/**
 * Invite fees are only the payments to the inviter that came with an equal payment from the same
 * wallet to the app treasury in the same trade: the fee split pays both halves (within 1 unit of rounding).
 */
export function matchInvitePayments(toInviter: AssetTransfer[], toTreasury: AssetTransfer[]): InvitePayment[] {
  const used = new Set<AssetTransfer>();
  const out: InvitePayment[] = [];
  for (const t of toInviter) {
    const value = big(t.rawContract.value);
    if (value <= BigInt(0) || !isFeeAsset(tokenOf(t))) continue;
    const pair = toTreasury.find(
      (f) =>
        !used.has(f) &&
        // A payment is never its own pair (the treasury's wallet would otherwise count every fee it gets).
        f.to.toLowerCase() !== t.to.toLowerCase() &&
        f.from.toLowerCase() === t.from.toLowerCase() &&
        tokenOf(f) === tokenOf(t) &&
        Math.abs(Number(BigInt(f.blockNum) - BigInt(t.blockNum))) <= SAME_TRADE_BLOCKS &&
        (big(f.rawContract.value) - value) ** BigInt(2) <= BigInt(1)
    );
    if (!pair) continue;
    used.add(pair);
    const decimals = Number(big(t.rawContract.decimal ?? "0x12"));
    out.push({
      hash: t.hash,
      from: t.from.toLowerCase(),
      symbol: t.asset ?? "?",
      token: tokenOf(t),
      amount: Number(value) / 10 ** decimals,
      time: t.metadata?.blockTimestamp ?? null,
    });
  }
  return out;
}

const transfers = (filter: Record<string, string>) => ({
  method: "alchemy_getAssetTransfers",
  params: [{ fromBlock: "0x0", toBlock: "latest", category: CATEGORIES, order: "desc", maxCount: "0x3e8", withMetadata: true, excludeZeroValue: true, ...filter }],
});

/** What an inviter has earned from invite fees, read from public transfers on Base. */
export async function loadInviteEarnings(inviter: string, deps: HistoryDeps): Promise<{ payments: InvitePayment[]; partial: boolean }> {
  const [res] = await deps.rpcBatch([transfers({ toAddress: inviter })]);
  const incoming = ((res as { transfers?: AssetTransfer[] } | null)?.transfers ?? []).filter((t) => isFeeAsset(tokenOf(t)));
  // shortcut: only the latest 1,000 incoming transfers and 40 paying wallets; page further if inviters outgrow it.
  const partial = Boolean((res as { pageKey?: string } | null)?.pageKey);
  const payers = [...new Set(incoming.map((t) => t.from.toLowerCase()))].slice(0, MAX_PAYERS);
  if (payers.length === 0) return { payments: [], partial };
  const fees = await deps.rpcBatch(payers.map((from) => transfers({ fromAddress: from, toAddress: LAUNCHPAD_TREASURY })));
  const toTreasury = fees.flatMap((r) => (r as { transfers?: AssetTransfer[] } | null)?.transfers ?? []);
  return { payments: matchInvitePayments(incoming, toTreasury), partial: partial || payers.length === MAX_PAYERS };
}
