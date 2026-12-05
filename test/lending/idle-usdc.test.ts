import { describe, expect, it } from "vitest";
import { decodeFunctionData, maxUint256, type PublicClient } from "viem";
import { AAVE_V3_POOL_ABI } from "@/lib/lending/constants";
import { buildUsdcDeposit, buildUsdcWithdraw, parseUsdc, readAaveUsdcPositionRows, type UsdcAccount } from "@/lib/lending/idle-usdc";

const USER = "0x1111111111111111111111111111111111111111";
const account: UsdcAccount = { walletRaw: BigInt(5_000_000), depositedRaw: BigInt(3_000_000), allowanceRaw: BigInt(0), hasLoan: false };
const decode = (data: `0x${string}`) => decodeFunctionData({ abi: AAVE_V3_POOL_ABI, data });

describe("idle USDC", () => {
  it("approves only when needed and deposits for the user's own address", () => {
    const calls = buildUsdcDeposit(USER, BigInt(2_000_000), account);
    expect(calls).toHaveLength(2);
    expect(decode(calls[1]!.data).args).toEqual(["0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", BigInt(2_000_000), USER, 0]);
    expect(buildUsdcDeposit(USER, BigInt(2_000_000), { ...account, allowanceRaw: BigInt(2_000_000) })).toHaveLength(1);
    expect(() => buildUsdcDeposit(USER, BigInt(6_000_000), account)).toThrow();
  });

  it("withdraws to the user, everything when no amount is given, never more than deposited", () => {
    expect(decode(buildUsdcWithdraw(USER, null, account)[0]!.data).args?.slice(1)).toEqual([maxUint256, USER]);
    expect(() => buildUsdcWithdraw(USER, BigInt(4_000_000), account)).toThrow();
  });

  it("lists the deposit as a position, and nothing for dust", async () => {
    const client = (held: bigint) => ({
      readContract: async ({ functionName, args }: { functionName: string; args: string[] }) =>
        functionName === "getReserveData"
          ? { configuration: BigInt(1) << BigInt(56), currentLiquidityRate: BigInt("33000000000000000000000000"), aTokenAddress: "0x2222222222222222222222222222222222222222" }
          : args[0] === USER ? held : BigInt(0),
    }) as unknown as PublicClient;
    const [row] = await readAaveUsdcPositionRows(client(BigInt(12_500_000)), USER);
    expect(row).toMatchObject({ assetSymbol: "USDC", suppliedUsd: 12.5, borrowedUsd: 0 });
    expect(row!.apy).toBeCloseTo(3.3);
    expect(await readAaveUsdcPositionRows(client(BigInt(9_000)), USER)).toEqual([]);
  });

  it("reads only plain positive amounts", () => {
    expect(parseUsdc("1.5")).toBe(BigInt(1_500_000));
    for (const bad of ["", "0", "-1", "1e6", "1.2345678", "abc"]) expect(parseUsdc(bad)).toBeNull();
  });
});
