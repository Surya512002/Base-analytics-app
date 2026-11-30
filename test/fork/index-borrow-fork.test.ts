/**
 * "Borrow against your index" on real Base, in simulation only (eth_simulateV1; nothing is signed or
 * sent). The account is Morpho Blue, which publicly holds several stock tokens and USDC.
 */
import { describe, expect, it } from "vitest";
import { createPublicClient, decodeFunctionResult, encodeFunctionData, erc20Abi, http, parseUnits, type PublicClient } from "viem";
import { base } from "viem/chains";
import { AAVE_V4_RESERVES, AAVE_V4_SPOKE, AAVE_V4_SPOKE_ABI } from "@/lib/lending/aave-v4/constants";
import { buildIndexBorrowCalls, buildRepayAndUnlockCalls, previewBorrow } from "@/lib/lending/aave-v4/index-borrow";
import { coveringRiskPremium } from "@/lib/lending/aave-v4/math";
import { readAaveV4Overview } from "@/lib/lending/aave-v4/read";
import { finalizeAppTransactionBatch } from "@/lib/utils/tx";

const RPC = process.env.ZAP_RPC_URL || "https://base-rpc.publicnode.com";
const client = createPublicClient({ chain: base, transport: http(RPC, { timeout: 60_000 }) });
const USER = "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb" as const;
const USDC = AAVE_V4_RESERVES.USDC.address as `0x${string}`;
const SYMBOLS = ["NVDAc", "GOOGLc", "SPCXc", "METAc", "MSFTc", "AAPLc"] as const;

describe("Borrow against your index (real Base)", { timeout: 600_000 }, () => {
  it("locks six stocks, borrows at the careful level, repays and gets every stock back", async () => {
    const overview = await readAaveV4Overview(client as unknown as PublicClient);
    const stocks = await Promise.all(
      SYMBOLS.map(async (symbol) => {
        const market = overview.stocks.find((s) => s.symbol === symbol)!;
        const balance = await client.readContract({ address: market.address, abi: erc20Abi, functionName: "balanceOf", args: [USER] });
        // A tenth of the holding, so the test stays well inside the market's limits.
        return { market, amountRaw: balance / BigInt(10) };
      })
    );
    const held = stocks.filter((s) => s.amountRaw > BigInt(0));
    expect(held.length).toBeGreaterThanOrEqual(4);

    const lines = held.map((s) => ({ usd: (Number(s.amountRaw) / 1e8) * s.market.priceUsd, collateralFactor: s.market.collateralFactor, on: true }));
    const preview = previewBorrow(lines, 0, 0, overview.usdc.availableUsd);
    expect(preview.carefulUsd).toBeGreaterThan(1);
    const borrowRaw = parseUnits(preview.carefulUsd.toFixed(2), 6);

    const open = finalizeAppTransactionBatch(
      buildIndexBorrowCalls({ user: USER, borrowRaw, stocks: held.map((s) => ({ address: s.market.address, reserveId: s.market.reserveId, amountRaw: s.amountRaw, needsApproval: true, collateralAlreadyOn: false })) })
    );
    const close = finalizeAppTransactionBatch(
      // The debt a moment after borrowing is the amount borrowed plus dust interest.
      buildRepayAndUnlockCalls({ user: USER, usdc: USDC, debtRaw: borrowRaw, needsApproval: true, locked: held.map((s) => ({ reserveId: s.market.reserveId, amountRaw: s.amountRaw })) })
    );
    const account = { to: AAVE_V4_SPOKE, data: encodeFunctionData({ abi: AAVE_V4_SPOKE_ABI, functionName: "getUserAccountData", args: [USER] }), value: BigInt(0) };
    const balances = held.map((s) => ({ to: s.market.address, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [USER] }), value: BigInt(0) }));
    const raw = (calls: { to: `0x${string}`; data: `0x${string}`; value?: bigint }[]) => calls.map((c) => ({ to: c.to, data: c.data, value: c.value ?? BigInt(0) }));

    const all = [...balances, ...raw(open), account, ...raw(close), account, ...balances];
    const sim = await client.simulateCalls({ account: USER, calls: all });
    sim.results.forEach((r, i) => expect(r.status, `step ${i}: ${String((r as { error?: Error }).error?.message ?? "").slice(0, 400)}`).toBe("success"));

    const readAccount = (i: number) => decodeFunctionResult({ abi: AAVE_V4_SPOKE_ABI, functionName: "getUserAccountData", data: sim.results[i]!.data! });
    const during = readAccount(balances.length + open.length);
    const after = readAccount(balances.length + open.length + 1 + close.length);
    const hf = Number(during.healthFactor) / 1e18;
    console.info(`[borrow] ${held.length} stocks, $${preview.collateralUsd.toFixed(2)} locked, borrowed $${preview.carefulUsd}; estimate HF ${(preview.power / preview.carefulUsd).toFixed(3)}, contract HF ${hf.toFixed(3)}`);
    // The app's estimate must not be rosier than the contract.
    expect(hf).toBeGreaterThan(1.9);
    expect(hf).toBeLessThan(2.1);
    expect(after.totalDebtValueRay).toBe(BigInt(0));
    balances.forEach((_, i) => expect(sim.results[sim.results.length - balances.length + i]!.data).toBe(sim.results[i]!.data));
  });

  // The interest the app shows depends on Aave's extra charge for riskier security.
  it.each([
    ["only the riskier stock", ["SPCXc"], 0.4],
    ["a safe stock covering part of the loan", ["NVDAc", "SPCXc"], 0.4],
    ["a safe stock covering all of it", ["AAPLc", "SPCXc"], 0.05],
  ] as const)("matches the contract's risk premium with %s", async (_name, symbols, share) => {
    const overview = await readAaveV4Overview(client as unknown as PublicClient);
    const held = await Promise.all(
      symbols.map(async (symbol) => {
        const market = overview.stocks.find((s) => s.symbol === symbol)!;
        const balance = await client.readContract({ address: market.address, abi: erc20Abi, functionName: "balanceOf", args: [USER] });
        // A small slice of the safe stock, so a bigger loan has to rest partly on the riskier one.
        const amountRaw = symbol === "NVDAc" ? balance / BigInt(100) : balance / BigInt(10);
        return { market, amountRaw };
      })
    );
    const lines = held.map((s) => ({ usd: (Number(s.amountRaw) / 1e8) * s.market.priceUsd, collateralFactor: s.market.collateralFactor, riskPremium: s.market.riskPremium, on: true }));
    const { power } = previewBorrow(lines, 0, 0, overview.usdc.availableUsd);
    const borrow = Math.floor(Math.min(power * share, overview.usdc.availableUsd));
    const calls = buildIndexBorrowCalls({ user: USER, borrowRaw: parseUnits(String(borrow), 6), stocks: held.map((s) => ({ address: s.market.address, reserveId: s.market.reserveId, amountRaw: s.amountRaw, needsApproval: true, collateralAlreadyOn: false })) });
    const account = { to: AAVE_V4_SPOKE, data: encodeFunctionData({ abi: AAVE_V4_SPOKE_ABI, functionName: "getUserAccountData", args: [USER] }) };
    const sim = await client.simulateCalls({ account: USER, calls: [...calls, account].map((c) => ({ to: c.to, data: c.data, value: BigInt(0) })) });
    sim.results.forEach((r, i) => expect(r.status, `step ${i}`).toBe("success"));
    const onChain = Number(decodeFunctionResult({ abi: AAVE_V4_SPOKE_ABI, functionName: "getUserAccountData", data: sim.results.at(-1)!.data! }).riskPremium) / 100;
    const estimate = coveringRiskPremium(lines, borrow);
    console.info(`[premium] ${symbols.join("+")} borrow $${borrow}: estimate ${estimate.toFixed(2)}%, contract ${onChain.toFixed(2)}%`);
    expect(Math.abs(estimate - onChain)).toBeLessThan(0.05);
  });
});
