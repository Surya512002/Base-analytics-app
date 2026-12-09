import { describe, expect, it } from "vitest";
import { encodeFunctionData, parseAbi } from "viem";
import { MORPHO_BUNDLER3, MORPHO_GENERAL_ADAPTER, checkDepositCalls, checkWithdrawCalls, normalizeVault, type EarnVault } from "@/lib/earn/base-earn";
import { assertTrustedApprovals } from "@/lib/security/trusted-spenders";

const USER = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e";
const VAULT = "0x0C7Bca9e3DD98396fFFF130E5E03097e3701e815";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const vault: EarnVault = {
  id: "steak", name: "steakUSDC", provider: "morpho", vaultAddress: VAULT,
  asset: { address: USDC, symbol: "USDC", decimals: 6 }, share: { address: VAULT, symbol: "steakUSDC", decimals: 18 },
  apy7dBps: 334, apy30dBps: null, tvlUsd: null, withdrawal: "instant", waitSeconds: null, paused: false, checked: true,
};

// The exact calls Base Earn returned for a 1 USDC deposit and withdrawal on 2026-12-09.
const DEPOSIT = [
  { to: USDC, value: "0", data: "0x095ea7b30000000000000000000000000c7bca9e3dd98396ffff130e5e03097e3701e81500000000000000000000000000000000000000000000000000000000000f4240" },
  { to: VAULT, value: "0", data: "0x6e553f6500000000000000000000000000000000000000000000000000000000000f4240000000000000000000000000742d35cc6634c0532925a3b844bc454e4438f44e" },
];
const BUNDLER = parseAbi(["function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)"]);
const ADAPTER = parseAbi(["function erc4626Withdraw(address vault, uint256 assets, uint256 maxSharePriceE27, address receiver, address owner)"]);
const ERC20 = parseAbi(["function approve(address spender, uint256 amount)"]);
const withdraw = (receiver: string, to = MORPHO_GENERAL_ADAPTER) => [
  { to: VAULT, value: "0", data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [MORPHO_GENERAL_ADAPTER, BigInt("1004000000000000000")] }) },
  {
    to: MORPHO_BUNDLER3, value: "0",
    data: encodeFunctionData({ abi: BUNDLER, functionName: "multicall", args: [[{ to: to as `0x${string}`, value: BigInt(0), skipRevert: false, callbackHash: `0x${"0".repeat(64)}`, data: encodeFunctionData({ abi: ADAPTER, functionName: "erc4626Withdraw", args: [VAULT, BigInt(1_000_000), BigInt(1), receiver as `0x${string}`, receiver as `0x${string}`] }) }]] }),
  },
];

describe("Base Earn call checks", () => {
  it("passes Base's real deposit, and the app's approval guard allows it", () => {
    const calls = checkDepositCalls(DEPOSIT, { user: USER, vault, assets: BigInt(1_000_000) });
    expect(calls).toHaveLength(2);
    expect(() => assertTrustedApprovals(calls)).not.toThrow();
  });

  it("refuses a deposit for a different amount, receiver or spender", () => {
    expect(() => checkDepositCalls(DEPOSIT, { user: USER, vault, assets: BigInt(2_000_000) })).toThrow();
    expect(() => checkDepositCalls(DEPOSIT, { user: "0x000000000000000000000000000000000000dEaD", vault, assets: BigInt(1_000_000) })).toThrow();
    const evil = [{ ...DEPOSIT[0]!, data: DEPOSIT[0]!.data.replace("0c7bca9e3dd98396ffff130e5e03097e3701e815", "000000000000000000000000000000000000dead") }, DEPOSIT[1]!];
    expect(() => checkDepositCalls(evil, { user: USER, vault, assets: BigInt(1_000_000) })).toThrow();
    expect(() => checkDepositCalls([...DEPOSIT, DEPOSIT[1]!], { user: USER, vault, assets: BigInt(1_000_000) })).toThrow();
    expect(() => checkDepositCalls([{ ...DEPOSIT[0]!, value: "1" }, DEPOSIT[1]!], { user: USER, vault, assets: BigInt(1_000_000) })).toThrow();
  });

  it("refuses a vault that is not on the reviewed list", () => {
    expect(() => checkDepositCalls(DEPOSIT, { user: USER, vault: { ...vault, vaultAddress: "0x000000000000000000000000000000000000dEaD" }, assets: BigInt(1_000_000) })).toThrow();
  });

  it("passes a withdrawal to the user and refuses one paid elsewhere or through another contract", () => {
    expect(checkWithdrawCalls(withdraw(USER), { user: USER, vault, assets: BigInt(1_000_000) })).toHaveLength(2);
    expect(() => checkWithdrawCalls(withdraw("0x000000000000000000000000000000000000dEaD"), { user: USER, vault, assets: BigInt(1_000_000) })).toThrow();
    expect(() => checkWithdrawCalls(withdraw(USER, "0x000000000000000000000000000000000000dEaD"), { user: USER, vault, assets: BigInt(1_000_000) })).toThrow();
    expect(() => checkWithdrawCalls(withdraw(USER), { user: USER, vault: { ...vault, withdrawal: "queued" }, assets: BigInt(1_000_000) })).toThrow();
  });

  it("keeps missing figures as null, never zero", () => {
    const v = normalizeVault({ vaultId: "x", vaultAddress: VAULT, name: "n", provider: "morpho", asset: vault.asset, share: vault.share, withdrawalMode: "synchronous", metrics: {} }, true)!;
    expect(v.apy7dBps).toBeNull();
    expect(v.tvlUsd).toBeNull();
    expect(v.withdrawal).toBe("instant");
  });
});
