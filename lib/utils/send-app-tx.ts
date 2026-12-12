import { getEip1193Provider } from "@/app/connection";
import type { ConnectionType } from "@/lib/types/wallet";
import { PAYMASTER_URL } from "@/lib/constants/env";
import { assertTrustedApprovals } from "@/lib/security/trusted-spenders";
import { txDebug, withTxDebug } from "@/lib/utils/tx-debug";
import { getSendCallsCapabilities, supportsPaymaster } from "@/lib/utils/paymaster";
import type { ContractCall } from "@/lib/utils/tx";
import {
  prepareCallsForWalletSendCalls,
  withBuilderSuffix,
  isB20FactoryAddress,
  isPreservedCalldataCall,
  assertBuilderAttribution,
  finalizeAppTransactionBatch,
  withStockGasHint,
  withStockGasGate,
  withStockGasPad,
  fitStockGasToTxCap,
  TOO_BIG_FOR_ONE_TX,
  STOCK_SWAP_GAS,
  canBundleViaMulticall3,
  bundleCallsViaMulticall3,
  hasBuilderSuffix,
  stripBuilderSuffix,
} from "@/lib/utils/tx";
import {
  detectMiniAppConnType,
  ensureBaseNetwork,
} from "@/lib/utils/wallet-connection";
import { gasLimitForB20Target } from "@/lib/b20/preflight";
import { createPublicOnlyBaseClient, withRpcRetry } from "@/lib/utils/base-rpc";
import { createPublicClient, http } from "viem";
import { baseSepolia } from "viem/chains";

const BASE_CHAIN_HEX = "0x2105" as const;

/** Network a send runs on. Mainnet unless a caller passes targetChainId 84532 (Drops on a test deployment). */
type Net = { chainId: 8453 | 84532; hex: string; client: () => ReturnType<typeof createPublicOnlyBaseClient> };
const MAINNET: Net = { chainId: 8453, hex: BASE_CHAIN_HEX, client: createPublicOnlyBaseClient };
const SEPOLIA: Net = {
  chainId: 84532,
  hex: "0x14a34",
  client: () =>
    createPublicClient({ chain: baseSepolia, transport: http("https://sepolia.base.org") }) as unknown as ReturnType<typeof createPublicOnlyBaseClient>,
};
const netFor = (chainId?: 8453 | 84532): Net => (chainId === 84532 ? SEPOLIA : MAINNET);
const WALLET_PROMPT_MS = 120_000;
const CALLS_POLL_MS = 120_000;
const BROADCAST_DETECT_MS = 30_000;
const ONCHAIN_WAIT_MS = 180_000;

type Eip1193 = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
};

type CallsStatus = {
  status?: string | number;
  receipts?: Array<{ transactionHash?: string; status?: string }>;
};

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out — check your wallet for a pending prompt`)),
      ms
    );
    promise
      .then((v) => {
        clearTimeout(timer);
        resolve(v);
      })
      .catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
  });
}

/** Some wallets throw plain { code, message } objects rather than Errors. */
function errorText(err: unknown): string {
  if (err && typeof err === "object") {
    const { code, message } = err as { code?: unknown; message?: unknown };
    return `${code ?? ""} ${message ?? ""}`.toLowerCase();
  }
  return String(err).toLowerCase();
}

function isUserRejection(err: unknown): boolean {
  const msg = errorText(err);
  return (
    msg.includes("reject") ||
    msg.includes("denied") ||
    msg.includes("cancel") ||
    msg.includes("4001")
  );
}

function isTxHash(value: string): boolean {
  return /^0x[a-fA-F0-9]{64}$/.test(value);
}

async function ensureActiveAccount(
  provider: Eip1193,
  from: string
): Promise<void> {
  const read = (await provider.request({ method: "eth_accounts" })) as string[];
  let match = read?.find((a) => a?.toLowerCase() === from.toLowerCase());
  if (match) return;

  const requested = (await provider.request({
    method: "eth_requestAccounts",
  })) as string[];
  match = requested?.find((a) => a?.toLowerCase() === from.toLowerCase());
  if (!match) {
    throw new Error(
      "Connected wallet does not match your profile — reconnect your wallet"
    );
  }
}

function buildLegacyTxParams(
  from: string,
  call: ContractCall
): Record<string, string> {
  const data = isPreservedCalldataCall(call)
    ? call.data
    : withBuilderSuffix(call.data);
  const params: Record<string, string> = {
    from,
    to: call.to,
    data,
  };
  if (call.value && call.value > BigInt(0)) {
    params.value = `0x${call.value.toString(16)}`;
  }
  if (call.gas && call.gas > BigInt(0)) {
    params.gas = `0x${call.gas.toString(16)}`;
  } else if (isB20FactoryAddress(call.to)) {
    const gas = gasLimitForB20Target(call.to);
    params.gas = `0x${gas.toString(16)}`;
  }
  return params;
}

// Unknown method, bad params, unauthorised, and EIP-5792's unsupported capability / chain / size / atomicity.
const UNSUPPORTED_CODES = [-32601, -32602, 4100, 4200, 5700, 5710, 5740, 5760];

function isSendCallsUnsupported(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  const msg = errorText(err);
  return (
    UNSUPPORTED_CODES.includes(code as number) ||
    msg.includes("not supported") ||
    msg.includes("unsupported") ||
    msg.includes("does not support") ||
    msg.includes("does not exist") ||
    msg.includes("method not found") ||
    msg.includes("unknown method") ||
    msg.includes("invalid method") ||
    msg.includes("invalid params")
  );
}

/**
 * The wallet turned wallet_sendCalls down, so nothing was submitted and another way may be tried.
 * Any other failure (timeout, lost connection, bad status) may follow a submission: never resend.
 */
class NotSentError extends Error {
  constructor(readonly reason: unknown) {
    super("The wallet did not accept the request");
  }
}

function extractCallsId(result: unknown): string | null {
  if (typeof result === "string" && result) return result;
  if (result && typeof result === "object" && "id" in result) {
    const id = (result as { id?: string }).id;
    if (id && typeof id === "string") return id;
  }
  return null;
}

function extractTxHashFromStatus(
  status: CallsStatus & { transactionHash?: string; hash?: string; txHash?: string }
): string | null {
  if (status.transactionHash?.startsWith("0x")) return status.transactionHash;
  if (status.hash?.startsWith("0x")) return status.hash;
  if (status.txHash?.startsWith("0x")) return status.txHash;
  for (const receipt of status.receipts ?? []) {
    if (receipt.transactionHash?.startsWith("0x")) {
      return receipt.transactionHash;
    }
    if ((receipt as any)?.hash?.startsWith("0x")) {
      return (receipt as any).hash;
    }
  }
  return null;
}

/** EIP-5792 uses numeric codes (100/200/500); some wallets still send strings. */
function normalizeCallsStatus(
  status: CallsStatus["status"]
): "pending" | "confirmed" | "failed" | "unknown" {
  if (status == null) return "unknown";
  if (typeof status === "number") {
    if (status >= 100 && status < 200) return "pending";
    if (status >= 200 && status < 300) return "confirmed";
    if (status >= 400) return "failed";
    return "unknown";
  }
  const s = String(status).toUpperCase();
  if (s === "PENDING" || s === "100") return "pending";
  if (s === "CONFIRMED" || s === "200") return "confirmed";
  if (s === "FAILED" || s === "REVERTED" || s === "500") return "failed";
  return "unknown";
}

/** Fail fast when the wallet returns a hash that never hits the mempool (common in Base App). */
async function assertTxVisibleOnBase(hash: string): Promise<void> {
  const pub = createPublicOnlyBaseClient();
  const deadline = Date.now() + BROADCAST_DETECT_MS;
  while (Date.now() < deadline) {
    try {
      const pending = await withRpcRetry(() =>
        pub.getTransaction({ hash: hash as `0x${string}` })
      );
      if (pending) return;
    } catch {
      /* not indexed yet or RPC hiccup */
    }
    await new Promise((r) => setTimeout(r, 1_500));
  }
  throw new Error(
    "Your wallet returned a transaction that isn't on Base yet. Check your wallet activity before launching again."
  );
}

// ERC-4337 EntryPoints (v0.6, v0.7, v0.8) and their UserOperationEvent.
const ENTRY_POINTS = [
  "0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789",
  "0x0000000071727de22e5e9d8baf0edac6f37da032",
  "0x4337084d9e255ff0702461cf8895ce9e3b5ff108",
];
const USER_OP_EVENT = "0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f";

/**
 * A smart wallet's calls run inside a bundler's transaction, which succeeds even when they revert: only the
 * EntryPoint's UserOperationEvent says so (its second data word is `success`).
 */
function userOpFailed(logs: ReadonlyArray<{ address: string; topics: readonly string[]; data: string }>, from: string): boolean {
  const sender = `0x${from.slice(2).toLowerCase().padStart(64, "0")}`;
  return logs.some(
    (l) =>
      ENTRY_POINTS.includes(l.address.toLowerCase()) &&
      l.topics[0] === USER_OP_EVENT &&
      l.topics[2]?.toLowerCase() === sender &&
      BigInt(`0x${l.data.slice(66, 130) || "0"}`) === BigInt(0)
  );
}

/**
 * Wait until the tx is mined, and say so only if it succeeded. A hash alone proves nothing: the wallet's own
 * "cancel" (a replacement transaction), a revert and a dropped transaction all leave a hash behind. Returns
 * the hash that actually mined (a sped-up transaction has a new one).
 */
async function waitForOnchainHash(hash: string, from: string, net: Net = MAINNET): Promise<string> {
  if (!isTxHash(hash)) {
    throw new Error("Wallet returned an invalid transaction hash");
  }
  const pub = net.client();
  let replaced: "cancelled" | "replaced" | null = null;
  let receipt: Awaited<ReturnType<typeof pub.waitForTransactionReceipt>>;
  try {
    receipt = await withRpcRetry(() =>
      pub.waitForTransactionReceipt({
        hash: hash as `0x${string}`,
        timeout: ONCHAIN_WAIT_MS,
        pollingInterval: 400,
        onReplaced: (r) => {
          if (r.reason !== "repriced") replaced = r.reason;
        },
      })
    );
  } catch {
    // Not seen mined in time (or the RPC kept failing): it may still land, so never call it done.
    throw new Error("Sent, but not confirmed yet. Check your wallet activity before trying again.");
  }
  // viem hands back the replacement's receipt, which for a cancel is a successful empty transaction.
  if (replaced === "cancelled") throw new Error("Transaction was cancelled in your wallet");
  if (replaced === "replaced") throw new Error("Transaction was replaced in your wallet by a different one");
  if (receipt.status !== "success" || userOpFailed(receipt.logs ?? [], from)) throw new Error("Transaction reverted on Base");
  return receipt.transactionHash ?? hash;
}

async function pollCallsStatus(provider: Eip1193, id: string, net: Net = MAINNET): Promise<string> {
  const deadline = Date.now() + CALLS_POLL_MS;
  // A batch id can look exactly like a transaction hash (Coinbase Wallet's does), so the shape proves nothing:
  // only a receipt on Base shows the wallet answered with the transaction itself.
  const pub = isTxHash(id) ? net.client() : null;
  while (Date.now() < deadline) {
    // A failed lookup says nothing about the batch: keep asking until the deadline.
    const raw = (await provider
      .request({ method: "wallet_getCallsStatus", params: [id] })
      .catch(() => null)) as CallsStatus | null;

    const state = normalizeCallsStatus(raw?.status);
    if (state === "confirmed") {
      // A batch that is not all-or-nothing can be "confirmed" with one of its transactions reverted.
      if (raw!.receipts?.some((r) => r.status === "0x0" || r.status === "reverted")) {
        throw new Error("Transaction reverted on Base");
      }
      const hash = extractTxHashFromStatus(raw!);
      if (hash) return hash;
    }
    if (state === "failed") {
      throw new Error("Your wallet reports this transaction failed. Check your wallet activity before trying again.");
    }
    if (pub) {
      try {
        if (await pub.getTransactionReceipt({ hash: id as `0x${string}` })) return id;
      } catch {
        /* not mined yet, or not a transaction at all */
      }
    }

    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error("Sent, but not confirmed yet. Check your wallet activity before trying again.");
}

/** Whether the wallet lets an app set a call's gas limit (ERC-8132). Sending it to one that doesn't is an error. */
async function supportsGasOverride(provider: Eip1193, from: string): Promise<boolean> {
  try {
    const caps = (await withTimeout(
      provider.request({ method: "wallet_getCapabilities", params: [from] }),
      3_000,
      "Wallet capabilities"
    )) as Record<string, { gasLimitOverride?: { supported?: boolean } }> | null;
    return Boolean(caps?.["0x0"]?.gasLimitOverride?.supported ?? caps?.["0x2105"]?.gasLimitOverride?.supported);
  } catch {
    return false;
  }
}

async function sendViaWalletSendCalls(
  provider: Eip1193,
  from: string,
  calls: ContractCall[],
  capabilities: Record<string, unknown>,
  net: Net = MAINNET
): Promise<string> {
  const needsGas = calls.some((c) => c.gas === STOCK_SWAP_GAS);
  const override = needsGas && (await supportsGasOverride(provider, from));
  const fitted = fitStockGasToTxCap(override ? calls : withStockGasPad(calls));
  if (!fitted) throw new Error(TOO_BIG_FOR_ONE_TX);
  const callPayload = prepareCallsForWalletSendCalls(fitted).map((call) => {
    const valueHex =
      call.value && call.value > BigInt(0)
        ? `0x${call.value.toString(16)}`
        : "0x0";
    const entry: Record<string, unknown> = {
      to: call.to,
      data: call.data,
      value: valueHex,
    };
    if (call.gas && call.gas > BigInt(0)) {
      entry.gas = `0x${call.gas.toString(16)}`;
      if (override) entry.capabilities = { gasLimitOverride: { value: `0x${call.gas.toString(16)}` } };
    }
    return entry;
  });

  let result: unknown;

  for (const version of ["1.0", "2.0.0"] as const) {
    try {
      result = await withTimeout(
        provider.request({
          method: "wallet_sendCalls",
          params: [
            {
              version,
              chainId: net.hex,
              from,
              calls: callPayload,
              capabilities,
            },
          ],
        }),
        WALLET_PROMPT_MS,
        "Wallet confirmation"
      );
      break;
    } catch (e) {
      // The sponsor's refusal ("request denied - policy rejected") also contains "denied"; it is not the user's.
      if (isUserRejection(e) && ((e as { code?: unknown })?.code === 4001 || !isPaymasterDenied(e))) throw e;
      const unsupported = isSendCallsUnsupported(e);
      if (version === "1.0" && unsupported) continue;
      if (unsupported || isPaymasterDenied(e)) throw new NotSentError(e);
      throw e;
    }
  }

  const id = extractCallsId(result);
  if (!id) {
    throw new Error("Your wallet did not say whether this was sent. Check your wallet activity before trying again.");
  }

  // Some wallets return a tx hash directly instead of a batch id.
  return pollCallsStatus(provider, id, net);
}

async function sendViaEthSendTransaction(
  provider: Eip1193,
  from: string,
  call: ContractCall
): Promise<string> {
  const hash = await withTimeout(
    provider.request({
      method: "eth_sendTransaction",
      params: [buildLegacyTxParams(from, call)],
    }),
    WALLET_PROMPT_MS,
    "Wallet confirmation"
  );

  if (!hash || typeof hash !== "string") {
    throw new Error("Transaction was not submitted");
  }
  return hash;
}

async function waitForTxMined(hash: string, from: string, net: Net = MAINNET): Promise<void> {
  await waitForOnchainHash(hash, from, net);
}

function isErc20ApproveCall(call: ContractCall): boolean {
  if (isB20FactoryAddress(call.to)) return false;
  const hex = call.data.toLowerCase();
  return hex.startsWith("0x095ea7b3");
}

/** Approve is isolated for legacy sequential wallets; atomic batches keep one on-chain tx. */
function groupCallsForExecution(
  calls: ContractCall[],
  atomic: boolean
): ContractCall[][] {
  if (atomic) return [calls];

  const groups: ContractCall[][] = [];
  let i = 0;
  while (i < calls.length) {
    if (isErc20ApproveCall(calls[i]!)) {
      groups.push([calls[i]!]);
      i++;
      continue;
    }
    const batch: ContractCall[] = [];
    while (i < calls.length && !isErc20ApproveCall(calls[i]!)) {
      batch.push(calls[i]!);
      i++;
    }
    if (batch.length) groups.push(batch);
  }
  return groups;
}

function isPaymasterDenied(err: unknown): boolean {
  const msg = errorText(err);
  return (
    msg.includes("paymaster") ||
    msg.includes("sponsor") ||
    msg.includes("request denied") ||
    msg.includes("not allowlisted") ||
    msg.includes("-32001")
  );
}

/** B20 factory launch legs must run first; other legs can be paymaster-sponsored. */
function partitionB20PreflightCalls(calls: ContractCall[]): {
  preflight: ContractCall[];
  main: ContractCall[];
} {
  const preflight: ContractCall[] = [];
  const main: ContractCall[] = [];
  for (const call of calls) {
    if (isB20FactoryAddress(call.to)) preflight.push(call);
    else main.push(call);
  }
  return { preflight, main };
}

/** Zero-value builder attribution companion(s) appended after B20 create. */
function isAttributionCompanionBatch(calls: ContractCall[]): boolean {
  if (calls.length === 0) return false;
  return calls.every((c) => {
    const bare = hasBuilderSuffix(c.data) ? stripBuilderSuffix(c.data) : c.data;
    return (
      bare === "0x" &&
      (!c.value || c.value === BigInt(0)) &&
      !isB20FactoryAddress(c.to)
    );
  });
}

function batchCanTryPaymaster(calls: ContractCall[]): boolean {
  if (calls.length === 0) return false;
  // A batch that spends ETH pays its own gas: the sponsor refuses the ETH fee transfer to the treasury
  // ("called address not in allowlist"), and the Base Account popup turns that into a user rejection.
  if (calls.some((c) => (c.value ?? BigInt(0)) > BigInt(0))) return false;
  return !calls.every((c) => isB20FactoryAddress(c.to));
}

async function sendWalletCallsWithPaymasterFallback(
  provider: Eip1193,
  from: string,
  calls: ContractCall[],
  tryPaymaster: boolean,
  stripSuffixForPreserved = false,
  net: Net = MAINNET
): Promise<string> {
  // The sponsor (paymaster) service is configured for Base mainnet only.
  if (tryPaymaster && net.chainId === 8453) {
    try {
      return await sendViaWalletSendCalls(
        provider,
        from,
        calls,
        getSendCallsCapabilities(stripSuffixForPreserved, { skipPaymaster: false }),
        net
      );
    } catch (e) {
      if (!(e instanceof NotSentError && isPaymasterDenied(e.reason))) throw e;
    }
  }

  return sendViaWalletSendCalls(
    provider,
    from,
    calls,
    getSendCallsCapabilities(stripSuffixForPreserved, { skipPaymaster: true }),
    net
  );
}

async function sendSingleCall(
  provider: Eip1193,
  from: string,
  call: ContractCall,
  opts: { preferSendCalls: boolean; net?: Net }
): Promise<string> {
  const stripSuffix = isPreservedCalldataCall(call);
  const tryPaymaster = !isB20FactoryAddress(call.to);

  if (opts.preferSendCalls) {
    try {
      return await sendWalletCallsWithPaymasterFallback(
        provider,
        from,
        [call],
        tryPaymaster,
        stripSuffix,
        opts.net
      );
    } catch (e) {
      if (!(e instanceof NotSentError)) throw e;
    }
  }

  return sendViaEthSendTransaction(provider, from, call);
}

async function sendCallGroup(
  provider: Eip1193,
  from: string,
  group: ContractCall[],
  opts: { preferSendCalls: boolean; atomicBatch: boolean; net?: Net }
): Promise<string> {
  if (group.length === 0) {
    throw new Error("No calls in group");
  }
  if (group.length === 1) {
    return sendSingleCall(provider, from, group[0]!, opts);
  }

  const tryPaymaster = batchCanTryPaymaster(group);

  if (opts.preferSendCalls) {
    try {
      return await sendWalletCallsWithPaymasterFallback(
        provider,
        from,
        group,
        tryPaymaster,
        false,
        opts.net
      );
    } catch (e) {
      if (!(e instanceof NotSentError)) throw e;
    }
  }

  // No call-by-call retry if this fails: the bundle may already be on its way.
  if (opts.atomicBatch && canBundleViaMulticall3(group)) {
    const hash = await sendViaEthSendTransaction(provider, from, bundleCallsViaMulticall3(group));
    return waitForOnchainHash(hash, from, opts.net);
  }

  // Sequential fallback: wait for each call (such as approve) to be mined
  // before submitting the next call (such as swap).
  // Note: preferSendCalls is false: the wallet refused wallet_sendCalls or never gets it.
  let lastHash = "";
  for (let i = 0; i < group.length; i++) {
    lastHash = await sendSingleCall(provider, from, group[i]!, { preferSendCalls: false, net: opts.net });
    if (i < group.length - 1) {
      await waitForTxMined(lastHash, from, opts.net);
    }
  }
  return lastHash;
}

async function sendGroupedAppCalls(
  provider: Eip1193,
  from: string,
  calls: ContractCall[],
  opts: { preferSendCalls: boolean; atomicBatch: boolean; net?: Net }
): Promise<string> {
  const useAtomic = opts.atomicBatch && (opts.preferSendCalls || canBundleViaMulticall3(calls));
  const groups = groupCallsForExecution(calls, useAtomic);
  let lastHash = "";
  for (let g = 0; g < groups.length; g++) {
    lastHash = await sendCallGroup(provider, from, groups[g]!, opts);
    if (!useAtomic && g < groups.length - 1) {
      await waitForTxMined(lastHash, from, opts.net);
    }
  }
  return lastHash;
}

/**
 * Decides whether transactions should attempt EIP-5792 batching via wallet_sendCalls.
 * 
 * Injected EOA wallets (MetaMask, Rabby, window.ethereum) must ALWAYS use sequential
 * eth_sendTransaction (approve, then the action) and NEVER receive wallet_sendCalls.
 * Even though MetaMask on Base/Base Sepolia supports EIP-5792 and returns atomicBatch: { supported: true }
 * (or status: "ready" / "supported") in wallet_getCapabilities, dispatching wallet_sendCalls causes MetaMask
 * to prompt the user with an unexpected EIP-7702 Account Upgrade delegation dialog.
 * 
 * In contrast, smart contract wallets (Coinbase Smart Wallet, Base Account, Farcaster miniapp)
 * natively support batching and continue to use wallet_sendCalls.
 */
/** True when this wallet signs a whole batch at once (smart wallets, mini apps); false for
 * browser wallets, which get one prompt per call. */
export async function walletBatchesCalls(connType: ConnectionType): Promise<boolean> {
  const inMiniApp = Boolean(await detectMiniAppConnType());
  if (connType === "coinbase" && !inMiniApp) return walletDoesAtomicBatch((await getEip1193Provider(connType)) as unknown as Eip1193);
  return prefersWalletSendCalls(connType, inMiniApp);
}

/**
 * The Coinbase connector covers the smart wallet (one all-or-nothing batch) and the browser extension's plain
 * account (no batches: it failed index buys). Ask the wallet; no answer counts as no, the MetaMask path.
 */
export async function walletDoesAtomicBatch(provider: Eip1193): Promise<boolean> {
  try {
    const [account] = ((await provider.request({ method: "eth_accounts" })) as string[] | null) ?? [];
    const caps = await getProviderCapabilities(provider, account);
    return (caps?.atomic as { status?: string } | undefined)?.status === "supported" ||
      (caps?.atomicBatch as { supported?: boolean } | undefined)?.supported === true;
  } catch {
    return false;
  }
}

/** True when the app's gas sponsor can pay this wallet's network fee (smart wallets and Coinbase Wallet, on Base). */
export async function walletGetsSponsor(connType: ConnectionType, account?: string): Promise<boolean> {
  if (supportsPaymaster(connType, Boolean(await detectMiniAppConnType()))) return true;
  // Coinbase Wallet (formerly the Base app) retired mini apps and opens the app as a plain web page, so the
  // mini-app check above is false there. Ask the wallet itself whether it takes a gas sponsor on Base.
  if (connType !== "coinbase" || !PAYMASTER_URL) return false;
  try {
    const provider = (await getEip1193Provider(connType)) as unknown as Eip1193;
    const caps = await getProviderCapabilities(provider, account);
    // The sponsor is only used through a batch request, which the extension's plain account doesn't get.
    return (caps?.paymasterService as { supported?: boolean } | undefined)?.supported === true && (await walletDoesAtomicBatch(provider));
  } catch {
    return false;
  }
}

export function prefersWalletSendCalls(
  connType: ConnectionType,
  inMiniApp: boolean
): boolean {
  // Injected EOA wallets never use wallet_sendCalls under any circumstances
  if (connType === "metamask" || connType === "injected") {
    return false;
  }
  if (inMiniApp) return true;
  return (
    connType === "farcaster" ||
    connType === "baseAccount" ||
    connType === "coinbase"
  );
}

/** B20 precompiles cannot use paymaster — user wallet pays gas. */
async function sendB20Launch(
  provider: Eip1193,
  from: string,
  call: ContractCall,
  connType: ConnectionType,
  inMiniApp: boolean
): Promise<string> {
  // Desktop browser wallets (MetaMask, Rabby, Coinbase extension) must use
  // eth_sendTransaction — wallet_sendCalls often returns ghost hashes outside Base App.
  const useSendCallsFirst =
    connType !== "metamask" &&
    connType !== "injected" &&
    (inMiniApp ||
      connType === "farcaster" ||
      connType === "baseAccount" ||
      connType === "coinbase");

  let hash: string | undefined;
  if (useSendCallsFirst) {
    try {
      hash = await sendViaWalletSendCalls(provider, from, [call], {});
    } catch (e) {
      if (!(e instanceof NotSentError)) throw e;
    }
  }
  hash ??= await sendViaEthSendTransaction(provider, from, call);
  await assertTxVisibleOnBase(hash);
  return waitForOnchainHash(hash, from);
}

export type SendAppTxOptions = {
  /**
   * Skip treasury companion after B20-only batches.
   * Prefer leaving this unset — companion is required for builder attribution on creates.
   */
  skipBuilderCompanion?: boolean;
  /**
   * When true (default), approve + swap + fee transfers run in one wallet_sendCalls batch. Browser
   * wallets sign each call, except a group of `anyCaller` calls, which goes through Multicall3.
   */
  atomicBatch?: boolean;
  /** Target chain id for transaction execution (8453 for Base Mainnet, 84532 for Base Sepolia) */
  targetChainId?: 8453 | 84532;
  /** Optional EIP-1193 provider override (useful for tests and custom injectors). */
  provider?: Eip1193;
};

/**
 * Sends one or more app contract calls (sponsored via paymaster in Base App / Coinbase Wallet) and returns
 * only once the transaction is confirmed on Base. Callers record points, fees and "done" messages from the
 * result, so it must never be a hash that was merely handed back by the wallet.
 */
export async function sendAppTransactions(
  connType: ConnectionType,
  from: string,
  calls: ContractCall[],
  options?: SendAppTxOptions
): Promise<string> {
  const hash = await sendAppTransactionsUnconfirmed(connType, from, calls, options);
  const mined = await waitForOnchainHash(hash, from, netFor(options?.targetChainId));
  // Holdings and balances listen for this and read the wallet again, past their caches.
  if (typeof window !== "undefined") window.dispatchEvent(new Event("base-tx-confirmed"));
  return mined;
}

async function sendAppTransactionsUnconfirmed(
  connType: ConnectionType,
  from: string,
  calls: ContractCall[],
  options?: SendAppTxOptions
): Promise<string> {
  if (calls.length === 0) {
    throw new Error("No transactions to send");
  }
  assertTrustedApprovals(calls);

  // Base Account's popup refuses a batch carrying our per-call gas limits ("make sure you have enough funds"),
  // so its stock calls get a gas gate instead; other wallets need the limits for the 0xef precompile.
  const batch = finalizeAppTransactionBatch(calls, {
    skipCompanion: options?.skipBuilderCompanion,
  }).flatMap((c) => (connType === "baseAccount" ? withStockGasGate(c) : [withStockGasHint(c)]));
  assertBuilderAttribution(batch);

  const provider = withTxDebug(
    options?.provider ??
    ((await getEip1193Provider(connType)) as unknown as Eip1193)
  );

  const net = netFor(options?.targetChainId);
  await ensureBaseNetwork(provider, net.chainId);
  await ensureActiveAccount(provider, from);

  const inMiniApp = Boolean(await detectMiniAppConnType());
  const preferSendCalls = connType === "coinbase" && !inMiniApp
    ? await walletDoesAtomicBatch(provider)
    : prefersWalletSendCalls(connType, inMiniApp);
  const atomicBatch = options?.atomicBatch !== false;
  txDebug("send", { connType, inMiniApp, preferSendCalls, from, calls: batch.map((c) => ({ to: c.to, value: c.value, gas: c.gas, data: c.data })) });

  const { preflight, main } = partitionB20PreflightCalls(batch);
  let workBatch = batch;

  if (preflight.length > 0 && main.length > 0) {
    const b20CreateOnly =
      preflight.length === 1 && isB20FactoryAddress(preflight[0]!.to);

    const createHash = b20CreateOnly
      ? await sendB20Launch(provider, from, preflight[0]!, connType, inMiniApp)
      : await sendGroupedAppCalls(provider, from, preflight, {
          preferSendCalls,
          atomicBatch,
        });

    if (!b20CreateOnly) {
      await waitForTxMined(createHash, from);
    }

    // B20 create + builder companion: attribute, but return the create hash for registration.
    if (isAttributionCompanionBatch(main)) {
      try {
        await sendGroupedAppCalls(provider, from, main, {
          preferSendCalls,
          atomicBatch: true,
        });
      } catch (e) {
        if (!isUserRejection(e)) {
          console.warn("[builder] attribution companion failed after B20 create", e);
        }
      }
      return createHash;
    }

    workBatch = main;
  }

  const b20Only =
    workBatch.length === 1 && isB20FactoryAddress(workBatch[0]!.to);

  if (b20Only) {
    return sendB20Launch(provider, from, workBatch[0]!, connType, inMiniApp);
  }

  if (workBatch.length > 1) {
    return sendGroupedAppCalls(provider, from, workBatch, {
      preferSendCalls,
      atomicBatch,
      net,
    });
  }

  return sendSingleCall(provider, from, workBatch[0]!, { preferSendCalls, net });
}

/** Sends an app contract call — sponsored via paymaster in Base App / Coinbase Wallet. */
export async function sendAppTransaction(
  connType: ConnectionType,
  from: string,
  call: ContractCall
): Promise<string> {
  return sendAppTransactions(connType, from, [call]);
}

/**
 * Query provider EIP-5792 capabilities for a given chain.
 */
export async function getProviderCapabilities(
  provider: Eip1193,
  account?: string,
  chainIdHex: string = BASE_CHAIN_HEX
): Promise<Record<string, unknown> | null> {
  try {
    const caps = (await provider.request({
      method: "wallet_getCapabilities",
      params: account ? [account] : [],
    })) as Record<string, Record<string, unknown>> | undefined;
    if (!caps || typeof caps !== "object") return null;
    const chainKey = caps[chainIdHex] || caps[String(parseInt(chainIdHex, 16))];
    return (chainKey as Record<string, unknown>) || null;
  } catch {
    return null;
  }
}
