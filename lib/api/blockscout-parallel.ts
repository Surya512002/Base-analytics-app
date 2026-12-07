import type { AlchemyTransfer } from "@/lib/types/wallet";
import {
  fetchBlockscoutNftTxs,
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
