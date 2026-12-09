import {
  createPublicClient,
  fallback,
  http,
  type Transport,
} from "viem";
import { base } from "viem/chains";
import { getAlchemyKey, BASE_PUBLIC_RPC, alchemyRpcForKey } from "@/lib/constants/env";

/**
 * Keyless public Base endpoints used as fallbacks.
 *
 * A single swap quote fans ~11 concurrent `eth_call`s out at once (3 Uniswap fee
 * tiers, 5 Slipstream tick spacings, 2 Aerodrome pool types).
 * `https://mainnet.base.org` rate-limits that burst and drops calls, and because
 * a failed quote is swallowed it reaches the user as a bogus "no route". Having
 * real alternates lets the fallback transport recover instead.
 */
const PUBLIC_BASE_RPCS = [
  BASE_PUBLIC_RPC,
  "https://base-rpc.publicnode.com",
  "https://base.drpc.org",
  "https://1rpc.io/base",
];

/** Ordered RPC URLs — public Base first (Alchemy free tier often hits monthly caps). */
export function getBaseRpcUrls(): string[] {
  const urls: string[] = [];
  const explicit =
    process.env.NEXT_PUBLIC_BASE_RPC_URL?.trim() ||
    process.env.BASE_RPC_URL?.trim() ||
    // Fork tests point the server at a local copy of Base.
    process.env.ANVIL_RPC_URL?.trim();
  const key = getAlchemyKey();
  const alchemy = key ? alchemyRpcForKey(key) : null;

  if (explicit && !explicit.includes("alchemy.com")) {
    urls.push(explicit);
  }
  urls.push(...PUBLIC_BASE_RPCS);
  if (explicit?.includes("alchemy.com")) {
    urls.push(explicit);
  } else if (alchemy) {
    urls.push(alchemy);
  }

  return [...new Set(urls)];
}

/**
 * Public Base RPCs only — use for launch / tx confirmation to avoid capped Alchemy keys.
 * One public node alone rate-limits often; a failed read here once made a stock sale use the wrong
 * decimals, so a throttled node now hands over to the next public one.
 */
export function createPublicOnlyBaseClient() {
  return createPublicClient({
    chain: base,
    pollingInterval: 400,
    transport: fallback(
      PUBLIC_BASE_RPCS.map((url) => http(url, { retryCount: 0, timeout: 20_000 })),
      { rank: false, retryCount: 2, retryDelay: 400 }
    ),
  });
}

/**
 * Note: JSON-RPC batching is deliberately NOT enabled. `https://mainnet.base.org`
 * rejects batched request arrays, which turns every quote — including ones for
 * pools that exist — into "RPC Request failed" and, because quote errors are
 * swallowed, into a bogus "no route" for the user.
 */
export function createBaseHttpTransport(): Transport {
  const urls = getBaseRpcUrls();
  // With backups, a throttled node (429) moves straight to the next one instead of being retried.
  const retryCount = urls.length > 1 ? 0 : 2;
  const transports = urls.map((url) =>
    http(url, { retryCount, retryDelay: 300, timeout: 20_000 })
  );
  if (transports.length === 1) return transports[0]!;
  return fallback(transports, { rank: false, retryCount: 1 });
}

export function createBasePublicClient() {
  return createPublicClient({
    chain: base,
    pollingInterval: 400,
    transport: createBaseHttpTransport(),
  });
}

/**
 * For screens that read many values at once: reads made together go out as one Multicall3 call.
 * (This is not JSON-RPC batching, which the public endpoint rejects.) Not for quotes or sending.
 */
export function createBatchedBaseReadClient() {
  return createPublicClient({
    chain: base,
    batch: { multicall: true },
    transport: createBaseHttpTransport(),
  });
}

export function isRpcRateLimitError(err: unknown): boolean {
  return isRpcInfrastructureError(err);
}

export function isRpcInfrastructureError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const cause =
    err instanceof Error && err.cause != null ? String(err.cause) : "";
  const combined = `${msg} ${cause}`.toLowerCase();
  return /compute units|rate limit|429|capacity|too many requests|throughput|monthly capacity|rpc request failed|fetch failed|eai_again|network|timeout|503|502|504/i.test(
    combined
  );
}

export async function withRpcRetry<T>(
  fn: () => Promise<T>,
  attempts = 4
): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!isRpcRateLimitError(e) || i === attempts - 1) throw e;
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw last;
}
