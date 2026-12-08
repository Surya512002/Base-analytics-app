import type { Redis } from "ioredis";

/** Monday (UTC) of the week `at` falls in, as YYYY-MM-DD: the board resets every Monday. */
export function weekOf(at: Date): string {
  const d = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const boardKey = (week: string) => `ref:board:${week}`;
const seenKey = (hash: string) => `ref:paid:${hash.toLowerCase()}`;
const BOARD_TTL_S = 60 * 60 * 24 * 35;
const SEEN_TTL_S = 60 * 60 * 24 * 14;

/** Claims a trade so its fee is counted and announced once, however often it is reported. */
export async function claimPaidTrade(redis: Redis, hash: string): Promise<boolean> {
  return (await redis.set(seenKey(hash), "1", "EX", SEEN_TTL_S, "NX")) === "OK";
}

export async function addToBoard(redis: Redis, inviter: string, usd: number, at = new Date()): Promise<void> {
  if (!(usd > 0)) return;
  const key = boardKey(weekOf(at));
  await redis.multi().zincrby(key, usd, inviter.toLowerCase()).expire(key, BOARD_TTL_S).exec();
}

export type BoardRow = { wallet: string; usd: number };

/** This week's top inviters by invite fees checked on Base, highest first. */
export async function readBoard(redis: Redis, limit = 10, at = new Date()): Promise<BoardRow[]> {
  const flat = await redis.zrevrange(boardKey(weekOf(at)), 0, limit - 1, "WITHSCORES");
  const rows: BoardRow[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) rows.push({ wallet: flat[i]!, usd: Number(flat[i + 1]) });
  return rows;
}
