import { describe, expect, it } from "vitest";
import { costBasis, holdingResult, saleResult, type Transfer } from "@/lib/stocks/cost-basis";

const W = "0xwallet";
const USDC = "0xusdc";
const FEE = "0xfee";
const HUB = "0xhub";
const A = "0xaaa";
const B = "0xbbb";
const rules = { wallet: W, usdc: USDC, treasury: FEE, custody: [HUB], isStock: (t: string) => t === A || t === B };

let n = 0;
const t = (hash: string, token: string, from: string, to: string, amount: number): Transfer => ({ hash, block: ++n, logIndex: n, token, from, to, amount });
const buy = (hash: string, token: string, qty: number, usd: number) => [t(hash, USDC, W, "0xpool", usd), t(hash, token, "0xpool", W, qty)];
const sell = (hash: string, token: string, qty: number, usd: number) => [t(hash, token, W, "0xpool", qty), t(hash, USDC, "0xpool", W, usd)];
const run = (list: Transfer[]) => costBasis(list, rules);

describe("costBasis", () => {
  it("averages buys, counts the app fee, and books profit on a sale", () => {
    const p = run([...buy("1", A, 1, 99), t("1", USDC, W, FEE, 1), ...buy("2", A, 1, 200), ...sell("3", A, 1, 180)])[A]!;
    expect(p.knownQty).toBeCloseTo(1);
    expect(p.knownCostUsd).toBeCloseTo(150);
    expect(p.realizedUsd).toBeCloseTo(30);
  });

  it("splits a basket by neighbouring pairs and shares its one fee", () => {
    const r = run([...buy("1", A, 1, 30), ...buy("1", B, 2, 10), t("1", USDC, W, FEE, 4)]);
    expect(r[A]!.knownCostUsd).toBeCloseTo(33);
    expect(r[B]!.knownCostUsd).toBeCloseTo(11);
  });

  it("counts an inviter's equal half of the fee as fee, so a basket stays priced", () => {
    const r = run([...buy("1", A, 1, 30), ...buy("1", B, 2, 10), t("1", USDC, W, FEE, 2), t("1", USDC, W, "0xinviter", 2)]);
    expect(r[A]!.knownCostUsd).toBeCloseTo(33);
    expect(r[B]!.knownCostUsd).toBeCloseTo(11);
    // A USDC payment that matches no fee half is not a fee.
    expect(run([...buy("2", A, 1, 30), ...buy("2", B, 2, 10), t("2", USDC, W, FEE, 2), t("2", USDC, W, "0xother", 5)])[A]!.knownQty).toBe(0);
  });

  it("never guesses: gifts, one lump of USDC for two stocks, and unrelated flows stay unknown", () => {
    const r = run([t("1", A, "0xfriend", W, 1), t("2", USDC, W, "0xzap", 40), t("2", A, "0xzap", W, 1), t("2", B, "0xzap", W, 1)]);
    expect(r[A]).toMatchObject({ knownQty: 0, unknownQty: 2 });
    expect(r[B]).toMatchObject({ knownQty: 0, unknownQty: 1 });
  });

  it("keeps the cost through a loan: the borrowed USDC is not a sale price", () => {
    const list = [...buy("1", A, 2, 100), t("2", A, W, HUB, 2), t("2", USDC, HUB, W, 30), t("3", A, HUB, W, 2)];
    expect(run(list.slice(0, 4))[A]).toMatchObject({ knownQty: 2, knownCostUsd: 100, realizedUsd: 0 });
    expect(run(list)[A]).toMatchObject({ knownQty: 2, knownCostUsd: 100, unknownQty: 0 });
  });

  it("leaves nothing behind after a full sale", () => {
    expect(run([...buy("1", A, 0.1, 10), ...buy("2", A, 0.2, 20), ...sell("3", A, 0.30000000000000004 - 1e-12, 31)])[A]).toMatchObject({ knownQty: 0, knownCostUsd: 0 });
  });

  it("drops cost in proportion when tokens simply leave the wallet", () => {
    expect(run([...buy("1", A, 4, 100), t("2", A, W, "0xother", 1)])[A]).toMatchObject({ knownQty: 3, knownCostUsd: 75, realizedUsd: 0 });
  });
});

describe("results", () => {
  const p = { knownQty: 2, knownCostUsd: 100, unknownQty: 0, realizedUsd: 0, trades: [] };
  it("prices a holding and a quoted sale against what was paid", () => {
    expect(holdingResult(p, 2, 60)).toMatchObject({ avgPaidUsd: 50, gainUsd: 20, gainPct: 20, partial: false });
    expect(holdingResult(p, 3, 60)).toMatchObject({ qty: 2, partial: true });
    expect(saleResult(p, 1, 45)).toMatchObject({ costUsd: 50, gainUsd: -5, gainPct: -10 });
  });
  it("says nothing when part of the sale has no known cost", () => {
    expect(saleResult({ ...p, unknownQty: 1 }, 1, 45)).toBeNull();
    expect(saleResult(p, 3, 150)).toBeNull();
    expect(holdingResult(undefined, 1, 10)).toBeNull();
  });
});
