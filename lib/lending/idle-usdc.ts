import { erc20Abi, maxUint256, parseAbi, parseUnits, type Address, type PublicClient } from "viem";
import { AAVE_V3_POOL_BASE, USDC_BASE_ADDRESS } from "@/lib/lending/constants";
import { buildAttributedAaveSupplyCall, buildAttributedAaveWithdrawCall, buildAttributedApproveCall } from "@/lib/lending/builder-attribution";
import type { ContractCall } from "@/lib/utils/tx";
import type { UserProtocolPosition } from "@/lib/lending/user-positions";

/** USDC lying idle in the wallet, lent out on Aave V3 on Base and taken back. */

const USDC = USDC_BASE_ADDRESS as Address;

const POOL_READS = parseAbi([
  "function getReserveData(address asset) view returns ((uint256 configuration, uint128 liquidityIndex, uint128 currentLiquidityRate, uint128 variableBorrowIndex, uint128 currentVariableBorrowRate, uint128 currentStableBorrowRate, uint40 lastUpdateTimestamp, uint16 id, address aTokenAddress, address stableDebtTokenAddress, address variableDebtTokenAddress, address interestRateStrategyAddress, uint128 accruedToTreasury, uint128 unbacked, uint128 isolationModeTotalDebt))",
  "function getUserAccountData(address user) view returns (uint256 totalCollateralBase, uint256 totalDebtBase, uint256 availableBorrowsBase, uint256 currentLiquidationThreshold, uint256 ltv, uint256 healthFactor)",
]);

export interface UsdcMarket {
  /** Percent a year, as the contract states it right now. */
  ratePct: number;
  /** USDC that can be withdrawn by everyone together right now. */
  availableUsdc: number;
  aToken: Address;
  /** False when Aave has paused or frozen new deposits. */
  open: boolean;
}

export interface UsdcAccount {
  walletRaw: bigint;
  depositedRaw: bigint;
  allowanceRaw: bigint;
  /** The wallet already owes money on Aave V3, so a deposit also backs that loan. */
  hasLoan: boolean;
}

const flag = (configuration: bigint, bit: number) => ((configuration >> BigInt(bit)) & BigInt(1)) === BigInt(1);

export async function readUsdcMarket(client: PublicClient): Promise<UsdcMarket> {
  const r = await client.readContract({ address: AAVE_V3_POOL_BASE, abi: POOL_READS, functionName: "getReserveData", args: [USDC] });
  const available = await client.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [r.aTokenAddress] });
  return {
    ratePct: Number(r.currentLiquidityRate) / 1e25,
    availableUsdc: Number(available) / 1e6,
    aToken: r.aTokenAddress,
    open: flag(r.configuration, 56) && !flag(r.configuration, 57) && !flag(r.configuration, 60),
  };
}

export async function readUsdcAccount(client: PublicClient, user: Address, aToken: Address): Promise<UsdcAccount> {
  const [walletRaw, depositedRaw, allowanceRaw, account] = await Promise.all([
    client.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
    client.readContract({ address: aToken, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
    client.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [user, AAVE_V3_POOL_BASE] }),
    client.readContract({ address: AAVE_V3_POOL_BASE, abi: POOL_READS, functionName: "getUserAccountData", args: [user] }),
  ]);
  return { walletRaw, depositedRaw, allowanceRaw, hasLoan: account[1] > BigInt(0) };
}

/** The positions panel's id for this deposit: it has no market drawer, so its buttons go to the idle-USDC card. */
export const AAVE_USDC_POSITION_ID = "aave-v3-usdc-supply";

/** The wallet's Aave V3 USDC deposit as a positions-panel row; nothing when under a cent. */
export async function readAaveUsdcPositionRows(client: PublicClient, user: Address): Promise<UserProtocolPosition[]> {
  const market = await readUsdcMarket(client);
  const raw = await client.readContract({ address: market.aToken, abi: erc20Abi, functionName: "balanceOf", args: [user] });
  const amount = Number(raw) / 1e6;
  if (amount < 0.01) return [];
  return [{
    id: AAVE_USDC_POSITION_ID,
    protocol: "aave",
    protocolName: "Aave V3",
    protocolBadge: "USDC deposit",
    marketId: AAVE_USDC_POSITION_ID,
    marketName: "USDC on Aave V3",
    assetSymbol: "USDC",
    assetName: "USD Coin",
    assetAddress: USDC,
    type: "supplied",
    suppliedAmount: amount,
    borrowedAmount: 0,
    suppliedFormatted: `${amount.toFixed(2)} USDC`,
    borrowedFormatted: "",
    suppliedUsd: amount,
    borrowedUsd: 0,
    apy: market.ratePct,
    apr: 0,
    healthFactor: null,
    ltv: null,
    liquidationPrice: null,
    explorerUrl: `https://basescan.org/token/${market.aToken}?a=${user}`,
    contractAddress: AAVE_V3_POOL_BASE,
    canAdd: true,
    canWithdraw: true,
    canBorrow: false,
    canRepay: false,
  }];
}

/** A typed amount in USDC units; null unless it is a plain number above zero. */
export function parseUsdc(text: string): bigint | null {
  if (!/^(\d+(\.\d{0,6})?|\.\d{1,6})$/.test(text.trim())) return null;
  const raw = parseUnits(text.trim(), 6);
  return raw > BigInt(0) ? raw : null;
}

export function buildUsdcDeposit(user: Address, amount: bigint, account: UsdcAccount): ContractCall[] {
  if (amount <= BigInt(0)) throw new Error("Enter an amount above zero");
  if (amount > account.walletRaw) throw new Error("That is more USDC than the wallet holds");
  const calls: ContractCall[] = [];
  if (account.allowanceRaw < amount) calls.push(buildAttributedApproveCall(USDC, AAVE_V3_POOL_BASE, amount));
  calls.push(buildAttributedAaveSupplyCall(USDC, amount, user));
  return calls;
}

/** `amount` null takes everything out, including interest earned up to the block it lands in. */
export function buildUsdcWithdraw(user: Address, amount: bigint | null, account: UsdcAccount): ContractCall[] {
  if (account.depositedRaw <= BigInt(0)) throw new Error("Nothing is deposited");
  if (amount != null && (amount <= BigInt(0) || amount > account.depositedRaw)) throw new Error("That is more than is deposited");
  return [buildAttributedAaveWithdrawCall(USDC, amount ?? maxUint256, user)];
}
