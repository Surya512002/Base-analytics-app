/** Shared reads for adapters. Every failure throws, so the engine reports it and keeps the last good list. */
const memo = new Map<string, { at: number; value: Promise<unknown> }>();
const TTL_MS = 120_000;

/** `pick` shrinks the reply before it is kept: some of these feeds are many megabytes. */
export function readJson<T>(url: string, pick: (json: any) => T): Promise<T> {
  const hit = memo.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>;
  // no-store: Next's fetch cache refuses bodies over 2MB
  const value = fetch(url, { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20_000) }).then(async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).host}`);
    return pick(await r.json());
  });
  memo.set(url, { at: Date.now(), value });
  value.catch(() => memo.delete(url));
  return value;
}

export interface MerklReward {
  identifier: string;
  type: string;
  apr: number;
  tvlUsd: number;
  tokens: string[];
}

/** Live Merkl reward campaigns for one protocol on Base. */
export function merklRewards(protocolId: string): Promise<MerklReward[]> {
  return readJson(`https://api.merkl.xyz/v4/opportunities?chainId=8453&status=LIVE&mainProtocolId=${protocolId}&items=100`, (list) => {
    if (!Array.isArray(list)) throw new Error("Merkl reply was not a list");
    return list.map((o: any): MerklReward => ({
      identifier: String(o.identifier ?? "").toLowerCase(),
      type: String(o.type ?? ""),
      apr: Number(o.apr) || 0,
      tvlUsd: Number(o.tvl) || 0,
      tokens: Array.isArray(o.tokens) ? o.tokens.map((t: any) => String(t.address).toLowerCase()) : [],
    }));
  });
}

export interface LlamaPool {
  id: string;
  project: string;
  apyBase: number;
  apyReward: number;
  tvlUsd: number;
  tokens: string[];
  average?: { apy: number; days: number };
}

/** DefiLlama's 30-day mean; under a week of history says too little to show. */
export function llamaAverage(p: { apyMean30d?: unknown; count?: unknown }): { apy: number; days: number } | undefined {
  const days = Math.min(30, Math.floor(Number(p.count) || 0));
  return typeof p.apyMean30d === "number" && Number.isFinite(p.apyMean30d) && days >= 7 ? { apy: p.apyMean30d, days } : undefined;
}

const LLAMA_PROJECTS = new Set(["makina", "uniswap-v3", "uniswap-v4", "pancakeswap-amm-v3"]);

export function llamaBasePools(): Promise<LlamaPool[]> {
  return readJson("https://yields.llama.fi/pools", (json) => {
    if (!Array.isArray(json?.data)) throw new Error("DefiLlama reply had no pools");
    return json.data
      .filter((p: any) => p.chain === "Base" && LLAMA_PROJECTS.has(p.project))
      .map((p: any): LlamaPool => ({
        id: String(p.pool),
        project: p.project,
        apyBase: Number(p.apyBase ?? p.apy) || 0,
        apyReward: Number(p.apyReward) || 0,
        tvlUsd: Number(p.tvlUsd) || 0,
        tokens: (p.underlyingTokens ?? []).filter(Boolean).map((a: string) => a.toLowerCase()),
        average: llamaAverage(p),
      }));
  });
}
