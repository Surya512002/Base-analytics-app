import { parseAbi } from "viem";
import { createPublicOnlyBaseClient } from "@/lib/utils/base-rpc";
import { BASE_OFFICIAL_REGISTRY } from "@/lib/stocks/base-official-registry";

const ERC20_DECIMALS_ABI = parseAbi(["function decimals() view returns (uint8)"]);

/** Every Coinbase stock token has 8 decimals. Knowing that without a chain read means a busy node can
 *  never make a stock sell use 18 and ask for 10 billion times the amount. */
const STOCKS = new Set(BASE_OFFICIAL_REGISTRY.map(([, , a]) => a.toLowerCase()));
const read = new Map<string, number>(); // decimals never change, so one good read is enough

/** Decimals known without a chain read, or null. */
export function knownErc20Decimals(address: string): number | null {
  const a = address.toLowerCase();
  return STOCKS.has(a) ? 8 : read.get(a) ?? null;
}

/** Read on-chain ERC-20 decimals (8 for cbBTC, 6 for USDC, 18 default). */
export async function fetchErc20Decimals(
  address: `0x${string}`,
  fallback = 18
): Promise<number> {
  const known = knownErc20Decimals(address);
  if (known != null) return known;
  try {
    const pub = createPublicOnlyBaseClient();
    const d = await pub.readContract({
      address,
      abi: ERC20_DECIMALS_ABI,
      functionName: "decimals",
    });
    const n = Number(d);
    if (Number.isFinite(n) && n >= 0 && n <= 18) {
      if (read.size > 5000) read.clear(); // addresses come from requests on the server
      read.set(address.toLowerCase(), n);
      return n;
    }
  } catch {
    /* fallback */
  }
  return fallback;
}
