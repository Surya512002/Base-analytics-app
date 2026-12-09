import { decodeFunctionData, getAddress, parseAbi, type Hex } from "viem";

/**
 * Base Earn (https://docs.base.org/sdks/base-earn/overview): Base's own API lists approved vaults and builds
 * the unsigned calls to deposit or withdraw. The user's wallet signs; nothing is held by Base or by us.
 *
 * The API's calls are never sent as they come. Each one is decoded and checked here first, so a changed or
 * spoofed reply can only fail, never send funds somewhere else.
 */
export const BASE_EARN_API = "https://api.base.org/earn/v1";

/**
 * Vaults reviewed for in-app deposits. Each was checked on Base on 2026-12-09: it holds code and its asset()
 * is the token the catalog says. A vault the catalog adds later is listed but can't be used until it is added here.
 */
export const REVIEWED_EARN_VAULTS: Record<string, { asset: string }> = {
  // steakUSDC (Base Earn wrapper of Steakhouse USDC on Morpho)
  "0x0c7bca9e3dd98396ffff130e5e03097e3701e815": { asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" },
  // Clearstar cbXRP Yield Vault (Upshift)
  "0x2c4198361f5af870ec2be0fffe243610cde7f84b": { asset: "0xcb585250f852c6c6bf90434ab21a00f02833a4af" },
};

/** Morpho's withdraw path on Base. The adapter's BUNDLER3() returns the bundler, and MORPHO() returns Morpho Blue. */
export const MORPHO_BUNDLER3 = "0x6bfd8137e702540e7a42b74178a4a49ba43920c4";
export const MORPHO_GENERAL_ADAPTER = "0xb98c948cfa24072e58935bc004a8a7b376ae746a";

export type EarnVault = {
  id: string;
  name: string;
  provider: string;
  asset: { address: string; symbol: string; decimals: number };
  share: { address: string; symbol: string; decimals: number };
  vaultAddress: string;
  /** Yearly rate over the last 7 and 30 days, in basis points. Null when Base sends none. */
  apy7dBps: number | null;
  apy30dBps: number | null;
  tvlUsd: number | null;
  withdrawal: "instant" | "queued";
  /** Seconds a queued withdrawal waits. */
  waitSeconds: number | null;
  paused: boolean;
  /** On the reviewed list and its asset() matched on Base just now. */
  checked: boolean;
};

export type EarnPosition = { vaultId: string; shares: string; assets: string };
export type EarnCall = { to: `0x${string}`; data: Hex; value: "0" };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** One catalog row into the shape the app shows. Missing figures stay null, never zero. */
export function normalizeVault(v: Record<string, unknown>, checked: boolean): EarnVault | null {
  const asset = v.asset as EarnVault["asset"] | undefined;
  const share = v.share as EarnVault["share"] | undefined;
  if (typeof v.vaultId !== "string" || typeof v.vaultAddress !== "string" || !asset?.address || !share?.address) return null;
  const metrics = (v.metrics ?? {}) as { apy?: Record<string, { totalBps?: number }>; tvlUsd?: string };
  return {
    id: v.vaultId,
    name: String(v.name ?? "Vault"),
    provider: String(v.provider ?? ""),
    asset,
    share,
    vaultAddress: v.vaultAddress,
    apy7dBps: num(metrics.apy?.sevenDay?.totalBps),
    apy30dBps: num(metrics.apy?.thirtyDay?.totalBps),
    tvlUsd: num(metrics.tvlUsd),
    withdrawal: v.withdrawalMode === "synchronous" ? "instant" : "queued",
    waitSeconds: num(v.redemptionLagSeconds),
    paused: v.depositsPaused === true,
    checked,
  };
}

const ERC20 = parseAbi(["function approve(address spender, uint256 amount)"]);
const VAULT = parseAbi(["function deposit(uint256 assets, address receiver)"]);
const BUNDLER = parseAbi(["function multicall((address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[] bundle)"]);
const ADAPTER = parseAbi(["function erc4626Withdraw(address vault, uint256 assets, uint256 maxSharePriceE27, address receiver, address owner)"]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
type Raw = { to?: unknown; data?: unknown; value?: unknown };

function plain(c: Raw): EarnCall {
  if (typeof c.to !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(c.to)) throw new Error("bad call target");
  if (typeof c.data !== "string" || !/^0x[0-9a-fA-F]*$/.test(c.data)) throw new Error("bad call data");
  if (c.value !== undefined && String(c.value) !== "0") throw new Error("a call would send ETH");
  return { to: getAddress(c.to), data: c.data as Hex, value: "0" };
}

/** A deposit must be exactly: approve the vault for this amount of its asset, then deposit it to the user. */
export function checkDepositCalls(raw: Raw[], o: { user: string; vault: EarnVault; assets: bigint }): EarnCall[] {
  if (!REVIEWED_EARN_VAULTS[o.vault.vaultAddress.toLowerCase()]) throw new Error("vault not reviewed");
  if (raw.length !== 2) throw new Error("unexpected number of calls");
  const [a, d] = raw.map(plain) as [EarnCall, EarnCall];
  if (!same(a.to, o.vault.asset.address)) throw new Error("approval is not on the vault's asset");
  const ap = decodeFunctionData({ abi: ERC20, data: a.data });
  if (!same(ap.args[0], o.vault.vaultAddress) || ap.args[1] !== o.assets) throw new Error("approval is not exactly this amount to the vault");
  if (!same(d.to, o.vault.vaultAddress)) throw new Error("deposit is not to the vault");
  const dp = decodeFunctionData({ abi: VAULT, data: d.data });
  if (dp.args[0] !== o.assets || !same(dp.args[1], o.user)) throw new Error("deposit is not this amount to your wallet");
  return [a, d];
}

/** An instant withdrawal must be: let Morpho's adapter move the shares, then withdraw this amount back to the user. */
export function checkWithdrawCalls(raw: Raw[], o: { user: string; vault: EarnVault; assets: bigint }): EarnCall[] {
  if (!REVIEWED_EARN_VAULTS[o.vault.vaultAddress.toLowerCase()]) throw new Error("vault not reviewed");
  if (o.vault.withdrawal !== "instant") throw new Error("this vault queues withdrawals");
  if (raw.length !== 2) throw new Error("unexpected number of calls");
  const [a, b] = raw.map(plain) as [EarnCall, EarnCall];
  if (!same(a.to, o.vault.share.address)) throw new Error("approval is not on the vault's shares");
  const ap = decodeFunctionData({ abi: ERC20, data: a.data });
  if (!same(ap.args[0], MORPHO_GENERAL_ADAPTER)) throw new Error("approval is not to Morpho's adapter");
  if (!same(b.to, MORPHO_BUNDLER3)) throw new Error("withdrawal is not through Morpho's bundler");
  const bundle = decodeFunctionData({ abi: BUNDLER, data: b.data }).args[0];
  if (bundle.length === 0) throw new Error("empty withdrawal");
  for (const step of bundle) {
    if (!same(step.to, MORPHO_GENERAL_ADAPTER) || step.value !== BigInt(0)) throw new Error("withdrawal step is not Morpho's adapter");
    const w = decodeFunctionData({ abi: ADAPTER, data: step.data });
    if (!same(w.args[0], o.vault.vaultAddress) || w.args[1] !== o.assets) throw new Error("withdrawal is not this amount from this vault");
    if (!same(w.args[3], o.user) || !same(w.args[4], o.user)) throw new Error("withdrawal does not pay your wallet");
  }
  return [a, b];
}
