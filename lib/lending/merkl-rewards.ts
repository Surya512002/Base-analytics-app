/** Reward money Merkl holds for a wallet: what can be claimed now and what is still accruing. */
export interface WaitingReward {
  symbol: string;
  claimable: number;
  pending: number;
  /** Dollars per token from Merkl; null when it gives no price. */
  price: number | null;
}

type Row = { amount?: string; claimed?: string; pending?: string; token?: { symbol?: string; decimals?: number; price?: number } };

/** Merkl's /users/{wallet}/rewards reply. Throws on an unreadable reply, so a failure is never shown as "nothing". */
export function waitingRewards(reply: unknown): WaitingReward[] {
  if (!Array.isArray(reply)) throw new Error("Merkl reply was not a list");
  return reply
    .flatMap((chain: { rewards?: Row[] }) => chain.rewards ?? [])
    .map((r): WaitingReward => {
      const { symbol, decimals, price } = r.token ?? {};
      if (!symbol || typeof decimals !== "number") throw new Error("Merkl reward had no token");
      const units = (v: bigint) => Number(v) / 10 ** decimals;
      const left = BigInt(r.amount ?? "0") - BigInt(r.claimed ?? "0");
      return { symbol, claimable: units(left > 0n ? left : 0n), pending: units(BigInt(r.pending ?? "0")), price: typeof price === "number" && price > 0 ? price : null };
    })
    .filter((r) => r.claimable > 0 || r.pending > 0);
}

/** Dollar total of one column, or null when any non-zero amount has no price. */
export function rewardsUsd(list: WaitingReward[], key: "claimable" | "pending"): number | null {
  return list.reduce<number | null>((sum, r) => (sum == null || r[key] === 0 ? sum : r.price == null ? null : sum + r[key] * r.price), 0);
}
