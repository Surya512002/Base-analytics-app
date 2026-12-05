import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { AAVE_V4_HUB, AAVE_V4_SPOKE } from "@/lib/lending/aave-v4/constants";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";
import { BASE_OFFICIAL_STOCKS } from "@/lib/stocks/base-verified";
import { costBasis, type CostPosition, type Transfer } from "@/lib/stocks/cost-basis";
import type { HistoryDeps } from "@/lib/plans/history-server";

const MAX_PAGES = 4;

type Row = { hash: string; blockNum: string; uniqueId?: string; from: string; to: string | null; rawContract?: { address?: string; value?: string; decimal?: string }; metadata?: { blockTimestamp?: string } };

/** One side (sent or received) of a wallet's transfers of `tokens`; `complete` is false when pages ran out. */
async function side(deps: HistoryDeps, filter: object): Promise<{ rows: Row[]; complete: boolean }> {
  const rows: Row[] = [];
  let pageKey: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const [res] = await deps.rpcBatch([
      { method: "alchemy_getAssetTransfers", params: [{ toBlock: "latest", category: ["erc20"], order: "asc", maxCount: "0x3e8", excludeZeroValue: true, withMetadata: true, ...filter, ...(pageKey ? { pageKey } : {}) }] },
    ]);
    if (!res) throw new Error("transfer lookup failed");
    const data = res as { transfers?: Row[]; pageKey?: string };
    rows.push(...(data.transfers ?? []));
    pageKey = data.pageKey;
    if (!pageKey) return { rows, complete: true };
  }
  return { rows, complete: false };
}

function toTransfer(r: Row): Transfer | null {
  const { address, value, decimal } = r.rawContract ?? {};
  const logIndex = Number(r.uniqueId?.split(":").pop());
  if (!address || !value || !decimal || !r.to || !Number.isInteger(logIndex)) return null;
  return { hash: r.hash, block: Number(r.blockNum), logIndex, token: address, from: r.from, to: r.to, amount: Number(BigInt(value)) / 10 ** Number(decimal), time: r.metadata?.blockTimestamp };
}

/**
 * Cost positions per stock address (lower case). `complete` false means the history was too long or had
 * an unreadable row, and nothing is returned: an average over part of a history would be wrong.
 */
export async function loadCostBasis(wallet: string, deps: HistoryDeps): Promise<{ complete: boolean; positions: Record<string, CostPosition> }> {
  const both = async (tokens: string[], fromBlock: string) => {
    const filter = { contractAddresses: tokens, fromBlock };
    const [sent, received] = await Promise.all([side(deps, { ...filter, fromAddress: wallet }), side(deps, { ...filter, toAddress: wallet })]);
    return { rows: [...sent.rows, ...received.rows], complete: sent.complete && received.complete };
  };

  const stocks = await both(BASE_OFFICIAL_STOCKS.map((s) => s.address), "0x0");
  if (!stocks.complete) return { complete: false, positions: {} };
  if (stocks.rows.length === 0) return { complete: true, positions: {} };
  // Money only matters from the first stock movement onwards, which keeps busy wallets within the page limit.
  const first = Math.min(...stocks.rows.map((r) => Number(r.blockNum)));
  const money = await both([USDC_BASE], `0x${first.toString(16)}`);
  const rows = [...stocks.rows, ...money.rows];
  const transfers = rows.map(toTransfer).filter((t): t is Transfer => t !== null);
  if (!money.complete || transfers.length !== rows.length) return { complete: false, positions: {} };

  return {
    complete: true,
    positions: costBasis(transfers, {
      wallet,
      usdc: USDC_BASE,
      treasury: LAUNCHPAD_TREASURY,
      custody: [AAVE_V4_HUB, AAVE_V4_SPOKE],
      isStock: (token) => Boolean(getTokenizedStockByAddress(token)),
    }),
  };
}
