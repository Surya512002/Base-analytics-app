/**
 * What a wallet paid for the stocks it holds, worked out from its own token transfers. Pure.
 * Average-cost method. A cost is only known when the same transaction moved USDC the other way;
 * anything else (gifts, transfers in, ETH purchases, unclear batches) is counted as "cost unknown",
 * never estimated.
 */

export interface Transfer {
  hash: string;
  block: number;
  logIndex: number;
  token: string;
  from: string;
  to: string;
  /** Token units, already divided by the token's decimals. */
  amount: number;
  /** ISO time of the block, when the source gave it. */
  time?: string;
}

/** One stock movement of the wallet. `usd` and `gainUsd` are null when they can't be known. */
export interface StockTrade {
  hash: string;
  block: number;
  time: string | null;
  /** "in" and "out" are movements with no USDC price: gifts, ETH purchases, unclear batches. */
  side: "buy" | "sell" | "in" | "out";
  qty: number;
  usd: number | null;
  /** Sales only, and only when the cost of everything sold is known. */
  gainUsd: number | null;
}

export interface CostPosition {
  /** Tokens whose purchase price is known (including any parked as loan security). */
  knownQty: number;
  /** USDC paid for them. */
  knownCostUsd: number;
  unknownQty: number;
  /** Profit or loss already taken by selling for USDC, on the known part. */
  realizedUsd: number;
  /** Oldest first. */
  trades: StockTrade[];
}

export interface CostBasisRules {
  wallet: string;
  usdc: string;
  /** Where the app's fee goes: USDC sent there is part of the price paid (or taken off the money received). */
  treasury: string;
  /** Contracts that only hold tokens for the wallet (lending). Moving there and back keeps the cost. */
  custody: string[];
  isStock: (token: string) => boolean;
}

/** Rounding and share-ratio dust we ignore when comparing token amounts. */
const SLACK = 0.005;

/** Token amounts below this are leftovers of floating point, not tokens. */
const DUST = 1e-9;

type Lot = { kq: number; kc: number; uq: number };
type Pos = Lot & { parked: Lot; realized: number; trades: StockTrade[] };

const empty = (): Lot => ({ kq: 0, kc: 0, uq: 0 });

/** Takes `qty` out of a lot, known and unknown tokens in proportion. */
function take(lot: Lot, qty: number): Lot {
  const total = lot.kq + lot.uq;
  const f = total > 0 ? Math.min(1, qty / total) : 0;
  const out = { kq: lot.kq * f, kc: lot.kc * f, uq: lot.uq * f };
  lot.kq -= out.kq;
  lot.kc -= out.kc;
  lot.uq -= out.uq;
  // Float residue after selling everything is not a holding.
  if (lot.kq < DUST) lot.kq = lot.kc = 0;
  if (lot.uq < DUST) lot.uq = 0;
  return out;
}

function add(lot: Lot, more: Lot) {
  lot.kq += more.kq;
  lot.kc += more.kc;
  lot.uq += more.uq;
}

type Move = { token: string; qty: number; usd: number | null };

/**
 * The USDC behind each stock movement of one transaction (qty and usd are signed from the wallet's view).
 * One stock: the net USDC. Several (a basket): only when the transfers come in neighbouring
 * stock/USDC pairs, one per swap, which is how a batch of single swaps logs them.
 */
function priceMoves(stock: Transfer[], money: Transfer[], fee: number, wallet: string): Move[] {
  const signed = (t: Transfer) => (t.to === wallet ? t.amount : -t.amount);
  const totals = new Map<string, number>();
  for (const t of stock) totals.set(t.token, (totals.get(t.token) ?? 0) + signed(t));
  const unpriced = () => [...totals].map(([token, qty]) => ({ token, qty, usd: null }));
  if (money.length === 0) return unpriced();

  if (totals.size === 1) {
    const [token, qty] = [...totals][0]!;
    const usd = money.reduce((a, t) => a + signed(t), 0) - fee;
    return [{ token, qty, usd: qty * usd < 0 ? usd : null }];
  }

  const all = [...stock, ...money].sort((a, b) => a.logIndex - b.logIndex);
  if (all.length !== stock.length * 2) return unpriced();
  const pairs: Array<{ token: string; qty: number; usd: number }> = [];
  for (let i = 0; i < all.length; i += 2) {
    const [a, b] = [all[i]!, all[i + 1]!];
    const s = stock.includes(a) ? a : b;
    const m = s === a ? b : a;
    if (!stock.includes(s) || !money.includes(m) || signed(s) * signed(m) >= 0) return unpriced();
    pairs.push({ token: s.token, qty: signed(s), usd: signed(m) });
  }
  // The single fee transfer of a batch is shared in proportion to what each swap moved.
  const gross = pairs.reduce((a, p) => a + Math.abs(p.usd), 0);
  return pairs.map((p) => ({ ...p, usd: p.usd - (fee * Math.abs(p.usd)) / gross }));
}

export function costBasis(transfers: Transfer[], rules: CostBasisRules): Record<string, CostPosition> {
  const low = (s: string) => s.toLowerCase();
  const wallet = low(rules.wallet);
  const usdc = low(rules.usdc);
  const treasury = low(rules.treasury);
  const custody = new Set(rules.custody.map(low));
  const positions = new Map<string, Pos>();
  const pos = (token: string) => {
    let p = positions.get(token);
    if (!p) positions.set(token, (p = { ...empty(), parked: empty(), realized: 0, trades: [] }));
    return p;
  };

  const txs = new Map<string, Transfer[]>();
  const ordered = transfers
    .map((t) => ({ ...t, token: low(t.token), from: low(t.from), to: low(t.to) }))
    .filter((t) => t.amount > 0 && t.from !== t.to && (t.from === wallet || t.to === wallet))
    .sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
  for (const t of ordered) txs.set(t.hash, [...(txs.get(t.hash) ?? []), t]);

  for (const list of txs.values()) {
    const stock: Transfer[] = [];
    const money: Transfer[] = [];
    let fee = 0;
    // The fee can be split: an equal USDC payment to whoever invited the wallet is the other half.
    const feeHalves = list.filter((t) => t.token === usdc && t.from === wallet && t.to === treasury).map((t) => t.amount);
    const isInviteHalf = (t: Transfer) => {
      const i = feeHalves.findIndex((a) => Math.abs(a - t.amount) <= 2e-6);
      if (i >= 0) feeHalves.splice(i, 1);
      return i >= 0;
    };
    for (const t of list) {
      const other = t.from === wallet ? t.to : t.from;
      if (t.token === usdc) {
        if (t.from === wallet && other === treasury) fee += t.amount;
        else if (t.from === wallet && isInviteHalf(t)) fee += t.amount;
        else if (!custody.has(other)) money.push(t); // a loan drawn or repaid is not a price
      } else if (rules.isStock(t.token)) {
        if (!custody.has(other)) stock.push(t);
        else {
          const p = pos(t.token);
          if (t.from === wallet) add(p.parked, take(p, t.amount));
          else {
            const back = take(p.parked, t.amount);
            add(p, back);
            const extra = t.amount - back.kq - back.uq;
            if (extra > 1e-9) p.uq += extra;
          }
        }
      }
    }
    if (stock.length === 0) continue;

    for (const m of priceMoves(stock, money, fee, wallet)) {
      const p = pos(m.token);
      if (m.qty === 0) continue;
      const trade: StockTrade = {
        hash: list[0]!.hash,
        block: list[0]!.block,
        time: list[0]!.time ?? null,
        side: m.usd == null ? (m.qty > 0 ? "in" : "out") : m.qty > 0 ? "buy" : "sell",
        qty: Math.abs(m.qty),
        usd: m.usd == null ? null : Math.abs(m.usd),
        gainUsd: null,
      };
      p.trades.push(trade);
      if (m.qty > 0) {
        if (m.usd == null) p.uq += m.qty;
        else add(p, { kq: m.qty, kc: -m.usd, uq: 0 });
      } else {
        const sold = take(p, -m.qty);
        if (m.usd == null) continue;
        const gain = m.usd * (sold.kq / -m.qty) - sold.kc;
        p.realized += gain;
        if (sold.kq >= -m.qty * (1 - SLACK)) trade.gainUsd = gain;
      }
    }
  }

  return Object.fromEntries(
    [...positions].map(([token, p]) => [token, { knownQty: p.kq + p.parked.kq, knownCostUsd: p.kc + p.parked.kc, unknownQty: p.uq + p.parked.uq, realizedUsd: p.realized, trades: p.trades }])
  );
}

export interface HoldingResult {
  avgPaidUsd: number;
  /** Tokens the figures cover. */
  qty: number;
  partial: boolean;
  gainUsd: number;
  gainPct: number;
}

/** Profit or loss on what is held now at `priceUsd`; null when no purchase price is known. */
export function holdingResult(p: CostPosition | undefined, heldQty: number, priceUsd: number | null): HoldingResult | null {
  if (!p || !(p.knownQty > 0) || !(p.knownCostUsd > 0) || !(heldQty > 0) || !priceUsd) return null;
  const qty = Math.min(heldQty, p.knownQty);
  const avgPaidUsd = p.knownCostUsd / p.knownQty;
  const cost = qty * avgPaidUsd;
  const gainUsd = qty * priceUsd - cost;
  return { avgPaidUsd, qty, partial: heldQty > qty * (1 + SLACK), gainUsd, gainPct: (gainUsd / cost) * 100 };
}

/**
 * Profit or loss of selling `sellQty` for `receiveUsd`, which is a live quote, so price impact and fees
 * are already in it. Null unless the cost of every token that could be in the sale is known.
 */
export function saleResult(p: CostPosition | undefined, sellQty: number, receiveUsd: number): { costUsd: number; gainUsd: number; gainPct: number } | null {
  if (!p || !(sellQty > 0) || !(receiveUsd > 0) || !(p.knownCostUsd > 0)) return null;
  if (p.unknownQty > p.knownQty * SLACK || sellQty > p.knownQty * (1 + SLACK)) return null;
  const costUsd = (p.knownCostUsd / p.knownQty) * sellQty;
  return { costUsd, gainUsd: receiveUsd - costUsd, gainPct: ((receiveUsd - costUsd) / costUsd) * 100 };
}
