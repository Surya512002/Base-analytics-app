import type { AlchemyTransfer } from "@/lib/types/wallet";
import {
  fetchBlockscoutNftTxs,
  fetchBlockscoutTokenTxs,
  fetchBlockscoutInternalTxs,
  fetchBlockscoutTxs,
} from "@/lib/api/blockscout";

/** Priority NFT bundle — always fetched with generous timeout. */
export async function fetchBlockscoutNftBundle(
  address: string,
  pages = 5
): Promise<AlchemyTransfer[]> {
  return fetchBlockscoutNftTxs(address, {
    deadlineMs: 18_000,
    maxPages: pages,
  }).catch(() => []);
}

/** Fast parallel snapshot: NFT + recent tokens + internals for score preview. */
export async function fetchBlockscoutQuickSnapshot(
  address: string
): Promise<AlchemyTransfer[]> {
  const addr = address.toLowerCase();
  const [nfts, tokens, internals, txs] = await Promise.all([
    fetchBlockscoutNftBundle(addr, 5),
    fetchBlockscoutTokenTxs(addr, { deadlineMs: 10_000, maxPages: 3 }),
    fetchBlockscoutInternalTxs(addr, { deadlineMs: 10_000, maxPages: 3 }),
    fetchBlockscoutTxs(addr, { deadlineMs: 8_000, maxPages: 2 }),
  ]);
  return [...nfts, ...tokens, ...internals, ...txs];
}
