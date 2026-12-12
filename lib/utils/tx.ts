import { toUtf8Bytes } from "ethers";
import { encodeFunctionData, parseAbi, type Abi, type Hex } from "viem";
import { BUILDER_CODE } from "@/lib/constants/env";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { gasLimitForB20Target } from "@/lib/b20/preflight";
import { B20_FACTORY_ADDRESS } from "@/lib/b20/constants";

const SUFFIX_TAIL = "0080218021802180218021802180218021";

/** B20 factory alone rejects non-canonical calldata (no builder suffix). */
export function isB20FactoryAddress(to: string): boolean {
  return to.toLowerCase() === B20_FACTORY_ADDRESS.toLowerCase();
}

/** Legacy helper checking if address starts with 0xb20. */
export function isB20PrecompileAddress(to: string): boolean {
  return to.toLowerCase().startsWith("0xb20");
}

/** Raw hex suffix (no 0x) appended to contract calldata for Base builder attribution. */
export function getBuilderSuffix(): string {
  const cb = toUtf8Bytes(BUILDER_CODE);
  const hex = Array.from(cb)
    .map((b: number) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${hex}${cb.length.toString(16).padStart(2, "0")}${SUFFIX_TAIL}`;
}

/** Viem `dataSuffix` / wallet capability form (with 0x prefix). */
export function getBuilderDataSuffix(): Hex {
  return `0x${getBuilderSuffix()}` as Hex;
}

export function hasBuilderSuffix(data: string): boolean {
  const normalized = data.toLowerCase();
  return normalized.endsWith(getBuilderSuffix().toLowerCase());
}

/** Append builder code once — safe to call on already-suffixed calldata. */
export function withBuilderSuffix(data: Hex): Hex {
  if (!data || data === "0x") {
    return getBuilderDataSuffix();
  }
  if (hasBuilderSuffix(data)) return data;
  return `${data}${getBuilderSuffix()}` as Hex;
}

/** Remove the builder suffix, for calls wrapped inside an outer call that carries it. */
export function stripBuilderSuffix(data: Hex): Hex {
  if (!hasBuilderSuffix(data)) return data;
  const suffix = getBuilderSuffix();
  return (`0x${data.slice(2).slice(0, -suffix.length)}`) as Hex;
}

/**
 * Calls for wallet_sendCalls keep the builder code in their calldata. The dataSuffix capability is
 * also requested, but it is optional: a wallet that ignores it must still send the code.
 */
export function prepareCallsForWalletSendCalls(
  calls: ContractCall[]
): ContractCall[] {
  return calls.map((call) =>
    isPreservedCalldataCall(call)
      ? call
      : { ...call, data: withBuilderSuffix(call.data) }
  );
}

/** ETH transfer with builder attribution in calldata. */
export function buildAttributedNativeTransfer(
  to: `0x${string}`,
  value: bigint
): ContractCall {
  return buildContractCall(to, "0x", value);
}

/**
 * Zero-value companion tx so B20-only batches still earn builder attribution
 * (B20 precompile calldata cannot include the suffix).
 */
export function buildBuilderAttributionCall(
  to: `0x${string}` = LAUNCHPAD_TREASURY
): ContractCall {
  return buildContractCall(to, "0x");
}

/** Normalize a batch so every non-B20 call carries builder attribution. */
export function finalizeAppTransactionBatch(
  calls: ContractCall[],
  opts?: { skipCompanion?: boolean }
): ContractCall[] {
  if (calls.length === 0) return calls;

  const normalized = calls.map((call) => {
    if (isPreservedCalldataCall(call)) return call;
    if (call.data === "0x" && call.value && call.value > BigInt(0)) {
      return buildAttributedNativeTransfer(call.to, call.value);
    }
    if (!hasBuilderSuffix(call.data)) {
      return { ...call, data: withBuilderSuffix(call.data) };
    }
    return call;
  });

  if (opts?.skipCompanion) return normalized;

  const hasB20 = normalized.some((c) => isB20FactoryAddress(c.to));
  const hasAttributedNonB20 = normalized.some(
    (c) => !isB20FactoryAddress(c.to) && hasBuilderSuffix(c.data)
  );

  if (hasB20 && !hasAttributedNonB20) {
    return [buildBuilderAttributionCall(), ...normalized];
  }

  // Every app transaction batch must carry the builder code at least once. If every call has
  // to be sent byte-for-byte (e.g. an aggregator other than 0x AllowanceHolder), add the
  // zero-value attribution call after them.
  if (!normalized.some((c) => hasBuilderSuffix(c.data))) {
    return [...normalized, buildBuilderAttributionCall()];
  }

  return normalized;
}

/**
 * The builder code is mandatory on every transaction the app sends. finalizeAppTransactionBatch adds it;
 * this is the last check before a wallet is asked, so a future change cannot silently drop it.
 */
export function assertBuilderAttribution(calls: readonly Pick<ContractCall, "data">[]): void {
  if (calls.length > 0 && !calls.some((c) => hasBuilderSuffix(c.data))) {
    throw new Error("Blocked: this transaction is missing the app's builder code");
  }
}

/**
 * Tokenized stocks are B20 tokens, and a swap that moves one only works with a gas limit above ~870,000 even
 * though it uses ~650,000: with less, the token reverts with "IG" (insufficient gas). Smart wallets size the
 * limit from their own estimate plus ~2%, then spend part of it on their own batching, so a swap could land
 * just under the line and fail (a real Coinbase Wallet transaction did). Calls that move a stock therefore
 * carry an explicit limit, so wallets that honour it have room, and wallets that estimate are unaffected.
 */
export const STOCK_SWAP_GAS = BigInt(1_500_000);
const B20_ADDRESS_IN_DATA = /b2(?:00){9}[0-9a-f]{20}/i;
const B20_TOKEN_ADDRESS = /^0xb2(?:00){9}[0-9a-f]{20}$/i;

/** Gives a call that moves a tokenized stock the gas limit it needs; other calls are returned as they are. */
export function withStockGasHint(call: ContractCall): ContractCall {
  if (call.gas || isB20FactoryAddress(call.to)) return call;
  // A stock token is a Base precompile (its code is just 0xef), which wallets often cannot estimate: a sale's
  // approve and fee transfer call it directly, and the Base app refused the whole sale ("Error generating transaction").
  if (B20_TOKEN_ADDRESS.test(call.to)) return { ...call, gas: gasLimitForB20Target(call.to) };
  return B20_ADDRESS_IN_DATA.test(call.data) ? { ...call, gas: STOCK_SWAP_GAS } : call;
}

export type ContractCall = {
  to: `0x${string}`;
  data: Hex;
  value?: bigint;
  /** Explicit gas for B20 precompiles when wallets cannot estimate. */
  gas?: bigint;
  /** Third-party swap calldata (0x) — must not append builder suffix. */
  preserveCalldata?: boolean;
  /**
   * The call does the same thing whoever sends it (no approval, balance, position or ownership of
   * the user's is involved). Only such calls may go through Multicall3, which becomes msg.sender.
   */
  anyCaller?: boolean;
};

/** Returns true when calldata must be sent exactly as quoted (0x AllowanceHolder, etc.). */
export function isPreservedCalldataCall(call: ContractCall): boolean {
  return call.preserveCalldata === true || isB20FactoryAddress(call.to);
}

export function buildContractCall(
  to: `0x${string}`,
  data: Hex,
  value?: bigint
): ContractCall {
  if (isB20FactoryAddress(to)) {
    return buildB20Call(to, data, value);
  }
  return {
    to,
    data: withBuilderSuffix(data),
    ...(value !== undefined ? { value } : {}),
  };
}

/** 0x AllowanceHolder on Base: what 0x's allowance-holder quotes send to. */
export const ZEROX_ALLOWANCE_HOLDER = "0x0000000000001fF3684f28c67538d4D072C22734" as const;

/**
 * Aggregator swaps. 0x AllowanceHolder ABI-decodes its arguments and ignores trailing bytes,
 * so it carries the builder suffix like any other call (verified by replaying real Base 0x
 * swaps with the suffix appended: test/fork/builder-code-fork.test.ts). Other aggregator
 * targets are sent exactly as quoted; their batch still gets attribution (see
 * finalizeAppTransactionBatch).
 */
export function buildExternalSwapCall(
  to: `0x${string}`,
  data: Hex,
  value?: bigint
): ContractCall {
  if (to.toLowerCase() === ZEROX_ALLOWANCE_HOLDER.toLowerCase()) {
    return buildContractCall(to, data, value);
  }
  return {
    to,
    data,
    preserveCalldata: true,
    ...(value !== undefined ? { value } : {}),
  };
}

/** B20 precompile call — canonical calldata only, no builder suffix. */
export function buildB20Call(
  to: `0x${string}`,
  data: Hex,
  value?: bigint
): ContractCall {
  return {
    to,
    data,
    gas: gasLimitForB20Target(to),
    ...(value !== undefined ? { value } : {}),
  };
}

/** Plain ETH transfer — includes builder attribution via calldata suffix. */
export function buildNativeTransferCall(
  to: `0x${string}`,
  value: bigint
): ContractCall {
  return { ...buildAttributedNativeTransfer(to, value), anyCaller: true };
}

export function encodeContractCall(
  to: `0x${string}`,
  abi: Abi,
  functionName: string,
  args?: readonly unknown[],
  value?: bigint
): ContractCall {
  const data = encodeFunctionData({
    abi,
    functionName: functionName as never,
    args: args as never,
  });
  return buildContractCall(to, data, value);
}

export function normalizeTxHash(tx: string): string | null {
  const match = tx.trim().match(/0x[a-fA-F0-9]{64}/);
  return match ? match[0] : null;
}

export function basescanTxUrl(tx: string): string | null {
  const hash = normalizeTxHash(tx);
  return hash ? `https://basescan.org/tx/${hash}` : null;
}

/** Canonical Multicall3 on Base — bundles swap + fee into one EOA transaction. */
export const MULTICALL3_ADDRESS =
  "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

const MULTICALL3_ABI = parseAbi([
  "function aggregate3Value((address target, bool allowFailure, uint256 value, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)",
]);

/**
 * True when calls can be wrapped in one Multicall3 aggregate3Value tx. Opt-in: anything that acts
 * for the user would revert there, or succeed and leave the result with Multicall3 (WETH deposit).
 */
export function canBundleViaMulticall3(calls: ContractCall[]): boolean {
  return calls.length > 1 && calls.every((c) => c.anyCaller === true);
}

/** Pack multiple app calls into a single Multicall3 transaction (EOA fallback). */
export function bundleCallsViaMulticall3(calls: ContractCall[]): ContractCall {
  let totalValue = BigInt(0);
  // A wallet may ignore our gas limit and send its own estimate, the bare minimum: a real Farcaster stock buy
  // was estimated at 522k and reverted with "IG". The pad makes any estimate leave the stock calls spare gas.
  const padded = withStockGasPad(calls.map(withStockGasHint));
  const inner = padded.map((call) => {
    const value = call.value ?? BigInt(0);
    totalValue += value;
    let callData: Hex = call.data;
    if (isPreservedCalldataCall(call)) {
      callData = call.data;
    } else if (hasBuilderSuffix(call.data)) {
      callData = stripBuilderSuffix(call.data);
    }
    if (!callData || callData === "0x") {
      callData = "0x";
    }
    return {
      target: call.to,
      allowFailure: false,
      value,
      callData,
    };
  });
  const data = encodeFunctionData({
    abi: MULTICALL3_ABI,
    functionName: "aggregate3Value",
    args: [inner],
  });
  // The bundle is a new call, so a stock swap inside it needs the gas limit set again.
  return withStockGasHint(buildContractCall(MULTICALL3_ADDRESS, data, totalValue));
}

/**
 * Fallback for a smart wallet that does not offer the gasLimitOverride capability. Such a wallet sets the
 * batch limit to about the least gas the whole batch can succeed with (measured on real transactions:
 * within 0.4%, short on the two that failed), so a stock call fails with "IG" whenever that is a hair low.
 * A last call that burns more gas than the stock token's ~245k spare-gas requirement makes the burn set
 * the limit instead, which leaves the stock calls before it well over what they need. It is Multicall3
 * calling the ecrecover precompile (about $0.01 on Base), runs after the swap, and cannot change it.
 */
/**
 * Base Account sets the batch gas to the least the batch succeeds with and refuses our per-call limits and
 * gasLimitOverride, so a stock call there fails "IG" whenever the pool moves in the same block. A gate call
 * before each stock call reverts unless that much gas is left, so the bundler's own search has to leave the
 * stock call its full limit. The gate is 14 bytes (revert if gasleft() < arg), deployed with CREATE2 by the
 * deterministic deployer 0x4e59b448…956C, salt 0, init 0x600e600c600039600e6000f36004355a10600957005b600080fd.
 */
export const STOCK_GAS_GATE = "0xa57ea2a91005E292854adda92ceFA6Cdf0B115F7" as const;

export function withStockGasGate(call: ContractCall): ContractCall[] {
  const bare = { ...call, gas: undefined };
  if (isB20FactoryAddress(call.to)) return [bare];
  const need = withStockGasHint(bare).gas;
  if (!need) return [bare];
  return [buildContractCall(STOCK_GAS_GATE, encodeFunctionData({ abi: STOCK_GAS_GATE_ABI, functionName: "check", args: [need] })), bare];
}

const STOCK_GAS_GATE_ABI = parseAbi(["function check(uint256 minGas) view"]);

const ECRECOVER_PRECOMPILE ="0x0000000000000000000000000000000000000001" as const;
const GAS_PAD_CALLS = 80;

export function withStockGasPad(calls: ContractCall[]): ContractCall[] {
  if (!calls.some((c) => c.gas === STOCK_SWAP_GAS)) return calls;
  const pad = buildContractCall(
    MULTICALL3_ADDRESS,
    encodeFunctionData({
      abi: MULTICALL3_ABI,
      functionName: "aggregate3Value",
      args: [Array.from({ length: GAS_PAD_CALLS }, () => ({ target: ECRECOVER_PRECOMPILE, allowFailure: true, value: BigInt(0), callData: "0x" as Hex }))],
    })
  );
  return [...calls, pad];
}

/** Base rejects any transaction above 2^24 gas (EIP-7825, Azul upgrade). */
export const BASE_TX_GAS_CAP = BigInt(16_777_216);
/** Measured on Base: a stock sale's swap needs up to ~876k (two hops to ETH), so never less than this. */
const STOCK_SWAP_GAS_FLOOR = BigInt(1_000_000);
/** A stock approve or fee transfer needs ~50k; it normally gets 200k, trimmed to this only in a big batch. */
const STOCK_DIRECT_GAS_FLOOR = BigInt(100_000);
const BATCH_OVERHEAD_GAS = BigInt(1_000_000);
/** What a wallet's own estimate of a call without a limit is counted as (approvals, transfers, plain swaps). */
const UNHINTED_CALL_GAS = BigInt(100_000);
export const TOO_BIG_FOR_ONE_TX = "That's more than Base allows in one transaction. Pick fewer tokens and do the rest in a second go. Nothing was sent.";

/**
 * A wallet that honours each call's limit adds them up into one transaction. Nine stock sales at 1.5M each went
 * over Base's cap and Coinbase Wallet answered "Error generating transaction". Lowers the stock limits to fit,
 * never under what each call was measured to need. Null when even that can't fit.
 */
export function fitStockGasToTxCap(calls: ContractCall[]): ContractCall[] | null {
  const total = (list: ContractCall[]) => list.reduce((sum, c) => sum + (c.gas ?? UNHINTED_CALL_GAS), BATCH_OVERHEAD_GAS);
  if (total(calls) <= BASE_TX_GAS_CAP) return calls;
  const isSwap = (c: ContractCall) => c.gas === STOCK_SWAP_GAS;
  const trimmed = calls.map((c) => (c.gas && c.gas > STOCK_DIRECT_GAS_FLOOR && B20_TOKEN_ADDRESS.test(c.to) && !isSwap(c) ? { ...c, gas: STOCK_DIRECT_GAS_FLOOR } : c));
  const swaps = BigInt(trimmed.filter(isSwap).length);
  const rest = total(trimmed.filter((c) => !isSwap(c)));
  if (rest + STOCK_SWAP_GAS * swaps <= BASE_TX_GAS_CAP) return trimmed;
  const perSwap = swaps > BigInt(0) ? (BASE_TX_GAS_CAP - rest) / swaps : BigInt(0);
  if (perSwap < STOCK_SWAP_GAS_FLOOR) return null;
  return trimmed.map((c) => (isSwap(c) ? { ...c, gas: perSwap } : c));
}

/** Active builder code — every app tx must include this attribution. */
export { BUILDER_CODE };
