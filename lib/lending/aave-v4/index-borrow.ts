/**
 * "Borrow against your index": lock several stocks in the Aave V4 Equities Hub and borrow USDC against
 * all of them at once, then repay and unlock them. Pure: the maths and the transaction list.
 */
import { encodeFunctionData, parseAbi } from "viem";
import { buildContractCall, type ContractCall } from "@/lib/utils/tx";
import { buildAaveV4BorrowUsdc, buildAaveV4RepayUsdc, buildAaveV4SupplyCollateral, buildAaveV4Withdraw } from "./calls";
import { AAVE_V4_SPOKE } from "./constants";
import { SAFE_HEALTH_FACTOR, borrowPower, healthFactor, maxBorrowUsd } from "./math";

/** The suggested loan keeps the health factor here: stocks could halve before any are sold. */
export const CAREFUL_HEALTH_FACTOR = 2;
/** Smaller loans aren't worth the network fee. */
export const MIN_BORROW_USD = 1;
export const STRESS_DROPS_PCT = [10, 20, 30, 50] as const;

export type CollateralLine = { usd: number; collateralFactor: number; on: boolean };

export type BorrowPreview = {
  /** Value of everything locked once the plan runs. */
  collateralUsd: number;
  power: number;
  debtUsd: number;
  healthFactor: number | null;
  /** How far all locked stocks could fall, percent, before some are sold. Null with no debt. */
  dropToSellPct: number | null;
  /** Largest new loan at the safety limit, and at the suggested careful level. */
  maxUsd: number;
  carefulUsd: number;
};

const floorCents = (n: number) => Math.floor(n * 100 + 1e-6) / 100;

/**
 * What a new loan of `borrowUsd` would look like. `lines` is every stock locked after the plan runs
 * (already locked and about to be locked); `availableUsd` is the USDC the market can lend.
 */
export function previewBorrow(lines: readonly CollateralLine[], debtUsd: number, borrowUsd: number, availableUsd: number): BorrowPreview {
  const power = borrowPower(lines);
  const debt = debtUsd + Math.max(0, borrowUsd || 0);
  const hf = healthFactor(power, debt);
  const cap = (target: number) => floorCents(Math.min(maxBorrowUsd(power, debtUsd, target), Math.max(0, availableUsd)));
  return {
    collateralUsd: lines.filter((l) => l.on).reduce((s, l) => s + l.usd, 0),
    power,
    debtUsd: debt,
    healthFactor: hf,
    dropToSellPct: hf === null ? null : Math.max(0, (1 - 1 / hf) * 100),
    maxUsd: cap(SAFE_HEALTH_FACTOR),
    carefulUsd: cap(CAREFUL_HEALTH_FACTOR),
  };
}

/** The same loan after every locked stock falls by each amount: would any be sold? */
export function stressTest(power: number, debtUsd: number, drops: readonly number[] = STRESS_DROPS_PCT) {
  return drops.map((dropPct) => {
    const hf = healthFactor(power * (1 - dropPct / 100), debtUsd);
    return { dropPct, healthFactor: hf, sold: hf !== null && hf < 1 };
  });
}

/** Why this loan can't be made, in plain words; null when it can. */
export function borrowProblem(p: { locking: number; borrowUsd: number; preview: BorrowPreview }): string | null {
  if (p.locking === 0 && p.preview.power <= 0) return "Choose at least one stock to lock.";
  if (p.preview.maxUsd < MIN_BORROW_USD) return `These stocks can't safely back a loan of $${MIN_BORROW_USD} or more.`;
  if (!Number.isFinite(p.borrowUsd) || p.borrowUsd < MIN_BORROW_USD) return `Borrow at least $${MIN_BORROW_USD}.`;
  if (p.borrowUsd > p.preview.maxUsd + 1e-6) return `The most you can borrow here is $${p.preview.maxUsd.toFixed(2)}.`;
  return null;
}

export type LockStock = { address: `0x${string}`; reserveId: bigint; amountRaw: bigint; needsApproval: boolean; collateralAlreadyOn: boolean };

const MULTICALL_ABI = parseAbi(["function multicall(bytes[] data) returns (bytes[])"]);

/**
 * The market runs a list of its own actions in one transaction, still as the sender. Token approvals go
 * first, so a browser wallet confirms each approval and then once for everything else.
 */
function inOneMarketCall(calls: ContractCall[]): ContractCall[] {
  const market = calls.filter((c) => c.to === AAVE_V4_SPOKE);
  if (market.length < 2) return calls;
  const data = encodeFunctionData({ abi: MULTICALL_ABI, functionName: "multicall", args: [market.map((c) => c.data)] });
  return [...calls.filter((c) => c.to !== AAVE_V4_SPOKE), buildContractCall(AAVE_V4_SPOKE, data)];
}

/** Exact approvals, then one market transaction that locks each chosen stock and borrows the USDC. */
export function buildIndexBorrowCalls(p: { user: `0x${string}`; stocks: readonly LockStock[]; borrowRaw: bigint }): ContractCall[] {
  const calls = p.stocks.flatMap((s) =>
    buildAaveV4SupplyCollateral({ token: s.address, reserveId: s.reserveId, amount: s.amountRaw, user: p.user, needsApproval: s.needsApproval, collateralAlreadyOn: s.collateralAlreadyOn })
  );
  return inOneMarketCall([...calls, ...buildAaveV4BorrowUsdc({ amount: p.borrowRaw, user: p.user })]);
}

/** Interest keeps building until the repayment lands, so approve and offer a little over today's debt. */
export function repayAmountRaw(debtRaw: bigint): bigint {
  return debtRaw + debtRaw / BigInt(1000) + BigInt(10_000);
}

/**
 * Pay off the whole loan (the market takes only what is owed) and take every locked stock back, in one
 * market transaction after the USDC approval. With no debt it only unlocks.
 */
export function buildRepayAndUnlockCalls(p: {
  user: `0x${string}`;
  usdc: `0x${string}`;
  debtRaw: bigint;
  needsApproval: boolean;
  locked: ReadonlyArray<{ reserveId: bigint; amountRaw: bigint }>;
}): ContractCall[] {
  const repay = p.debtRaw > BigInt(0) ? buildAaveV4RepayUsdc({ usdc: p.usdc, amount: repayAmountRaw(p.debtRaw), user: p.user, needsApproval: p.needsApproval }) : [];
  return inOneMarketCall([...repay, ...p.locked.filter((l) => l.amountRaw > BigInt(0)).flatMap((l) => buildAaveV4Withdraw({ reserveId: l.reserveId, amount: l.amountRaw, user: p.user }))]);
}
