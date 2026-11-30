import { describe, expect, it } from "vitest";
import { decodeFunctionData, erc20Abi, parseAbi } from "viem";
import { assertTrustedApprovals } from "@/lib/security/trusted-spenders";
import { finalizeAppTransactionBatch, hasBuilderSuffix } from "@/lib/utils/tx";
import { AAVE_V4_RESERVES, AAVE_V4_SPOKE } from "./constants";
import { borrowProblem, buildIndexBorrowCalls, buildRepayAndUnlockCalls, previewBorrow, repayAmountRaw, stressTest } from "./index-borrow";

const lines = [
  { usd: 100, collateralFactor: 70, on: true },
  { usd: 200, collateralFactor: 65, on: true },
  { usd: 50, collateralFactor: 70, on: false },
];
const USER = "0x1111111111111111111111111111111111111111" as const;
const NVDA = AAVE_V4_RESERVES.NVDAc;
const AAPL = AAVE_V4_RESERVES.AAPLc;

describe("previewBorrow", () => {
  it("counts only locked stocks and caps the loan at the safety limits", () => {
    const p = previewBorrow(lines, 0, 100, 1e9);
    expect(p.collateralUsd).toBe(300);
    expect(p.power).toBeCloseTo(200, 8); // 70 + 130
    expect(p.healthFactor).toBeCloseTo(2, 8);
    expect(p.dropToSellPct).toBeCloseTo(50, 8);
    expect(p.maxUsd).toBe(133.33);
    expect(p.carefulUsd).toBe(100);
  });

  it("never offers more than the market can lend, and takes existing debt into account", () => {
    expect(previewBorrow(lines, 0, 10, 40).maxUsd).toBe(40);
    expect(previewBorrow(lines, 60, 10, 1e9).maxUsd).toBe(73.33);
    expect(previewBorrow(lines, 500, 0, 1e9).maxUsd).toBe(0);
  });

  it("has no health factor without debt", () => {
    expect(previewBorrow(lines, 0, 0, 1e9)).toMatchObject({ healthFactor: null, dropToSellPct: null });
  });
});

describe("stressTest", () => {
  it("says which price falls would sell stocks", () => {
    const r = stressTest(200, 130);
    expect(r.map((x) => x.sold)).toEqual([false, false, false, true]);
    expect(r[1]!.healthFactor).toBeCloseTo((200 * 0.8) / 130, 8);
    expect(stressTest(200, 0).every((x) => !x.sold && x.healthFactor === null)).toBe(true);
  });
});

describe("borrowProblem", () => {
  const preview = previewBorrow(lines, 0, 0, 1e9);
  it("blocks loans that are empty, tiny or past the limit", () => {
    expect(borrowProblem({ locking: 2, borrowUsd: 100, preview })).toBeNull();
    expect(borrowProblem({ locking: 2, borrowUsd: 0.5, preview })).toContain("at least $1");
    expect(borrowProblem({ locking: 2, borrowUsd: Number.NaN, preview })).toContain("at least $1");
    expect(borrowProblem({ locking: 2, borrowUsd: 140, preview })).toContain("$133.33");
    expect(borrowProblem({ locking: 0, borrowUsd: 10, preview: previewBorrow([], 0, 10, 1e9) })).toContain("Choose");
    expect(borrowProblem({ locking: 1, borrowUsd: Number.NaN, preview: previewBorrow(lines, 500, 0, 1e9) })).toContain("can't safely back");
  });
});

describe("transactions", () => {
  const stock = (r: typeof NVDA | typeof AAPL, amount: number) => ({ address: r.address as `0x${string}`, reserveId: r.id, amountRaw: BigInt(amount), needsApproval: true, collateralAlreadyOn: false });
  const calls = buildIndexBorrowCalls({ user: USER, stocks: [stock(NVDA, 5), stock(AAPL, 7)], borrowRaw: BigInt(25_000_000) });

  const abi = parseAbi([
    "function multicall(bytes[])",
    "function supply(uint256,uint256,address)",
    "function setUsingAsCollateral(uint256,bool,address)",
    "function borrow(uint256,uint256,address)",
    "function repay(uint256,uint256,address)",
    "function withdraw(uint256,uint256,address)",
  ]);
  /** The market actions packed in one multicall, decoded in order. */
  const packed = (data: `0x${string}`) => {
    const outer = decodeFunctionData({ abi, data });
    expect(outer.functionName).toBe("multicall");
    return (outer.args![0] as readonly `0x${string}`[]).map((inner) => decodeFunctionData({ abi, data: inner }));
  };

  it("approves exact amounts, then locks and borrows in one attributed market call", () => {
    assertTrustedApprovals(calls);
    expect(calls).toHaveLength(3); // two approvals, one market call
    expect(decodeFunctionData({ abi: erc20Abi, data: calls[0]!.data }).args).toEqual([AAVE_V4_SPOKE, BigInt(5)]);
    expect(calls[2]!.to).toBe(AAVE_V4_SPOKE);
    const actions = packed(calls[2]!.data);
    expect(actions.map((a) => a.functionName)).toEqual(["supply", "setUsingAsCollateral", "supply", "setUsingAsCollateral", "borrow"]);
    expect(actions[4]!.args).toEqual([AAVE_V4_RESERVES.USDC.id, BigInt(25_000_000), USER]);
    for (const c of finalizeAppTransactionBatch(calls)) expect(hasBuilderSuffix(c.data)).toBe(true);
  });

  it("repays a little over the debt, then returns every locked stock", () => {
    const close = buildRepayAndUnlockCalls({ user: USER, usdc: AAVE_V4_RESERVES.USDC.address as `0x${string}`, debtRaw: BigInt(25_000_000), needsApproval: true, locked: [{ reserveId: NVDA.id, amountRaw: BigInt(5) }, { reserveId: AAPL.id, amountRaw: BigInt(0) }] });
    assertTrustedApprovals(close);
    expect(close).toHaveLength(2); // approve, then one market call
    expect(decodeFunctionData({ abi: erc20Abi, data: close[0]!.data }).args).toEqual([AAVE_V4_SPOKE, repayAmountRaw(BigInt(25_000_000))]);
    expect(packed(close[1]!.data).map((a) => a.functionName)).toEqual(["repay", "withdraw"]); // NVDA only
    expect(repayAmountRaw(BigInt(25_000_000))).toBe(BigInt(25_035_000));
  });

  it("only unlocks when nothing is owed", () => {
    expect(buildRepayAndUnlockCalls({ user: USER, usdc: USER, debtRaw: BigInt(0), needsApproval: true, locked: [{ reserveId: NVDA.id, amountRaw: BigInt(5) }] })).toHaveLength(1);
  });
});
