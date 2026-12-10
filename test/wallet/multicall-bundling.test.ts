import { describe, it, expect, vi } from "vitest";
import { decodeFunctionData, parseAbi } from "viem";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import {
  buildContractCall,
  buildNativeTransferCall,
  hasBuilderSuffix,
  stripBuilderSuffix,
  MULTICALL3_ADDRESS,
  type ContractCall,
} from "@/lib/utils/tx";
import { buildAaveV4SupplyCollateral } from "@/lib/lending/aave-v4/calls";
import { AAVE_V4_RESERVES, AAVE_V4_SPOKE } from "@/lib/lending/aave-v4/constants";

vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({
    getTransactionReceipt: async () => ({}),
    waitForTransactionReceipt: vi.fn(async () => ({ status: "success" })),
  }),
  withRpcRetry: (fn: () => unknown) => fn(),
}));

const USER = "0x1111111111111111111111111111111111111111";
const stock = Object.values(AAVE_V4_RESERVES).find((r) => r.address !== AAVE_V4_RESERVES.USDC.address)!;
const supplyAndLock = (needsApproval: boolean) =>
  buildAaveV4SupplyCollateral({
    token: stock.address as `0x${string}`,
    reserveId: stock.id,
    amount: BigInt(1000),
    user: USER,
    needsApproval,
    collateralAlreadyOn: false,
  });

async function send(connType: "metamask" | "injected" | "coinbase", calls: ContractCall[], atomic = true) {
  type Tx = { to: string; data: `0x${string}`; value: string };
  const sent: Array<{ method: string; params?: unknown[] }> = [];
  let n = 0;
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      sent.push({ method, params });
      if (method === "eth_chainId") return "0x2105";
      if (method === "eth_accounts") return [USER];
      if (method === "wallet_getCapabilities") return atomic ? { "0x2105": { atomic: { status: "supported" } } } : { "0x2105": {} };
      if (method === "eth_sendTransaction") return `0x${(++n).toString(16).padStart(64, "0")}`;
      if (method === "wallet_sendCalls") return `0x${"a".repeat(64)}`;
      return null;
    },
  };
  await sendAppTransactions(connType, USER, calls, { provider, atomicBatch: true });
  return {
    txs: sent.filter((s) => s.method === "eth_sendTransaction").map((s) => s.params![0] as Tx),
    batches: sent.filter((s) => s.method === "wallet_sendCalls").map((s) => (s.params![0] as { calls: Tx[] }).calls),
  };
}

describe("browser wallet batches and Multicall3", () => {
  for (const conn of ["metamask", "injected"] as const) {
    it(`${conn}: calls that act for the user are signed one by one, never through Multicall3`, async () => {
      for (const needsApproval of [false, true]) {
        const calls = supplyAndLock(needsApproval);
        const { txs, batches } = await send(conn, calls);
        expect(batches).toHaveLength(0);
        expect(txs.map((t) => t.to)).toEqual(calls.map((c) => c.to));
        for (const t of txs) expect(hasBuilderSuffix(t.data)).toBe(true);
      }
    });
  }

  it("one call that depends on the sender keeps the whole group out of Multicall3", async () => {
    const calls = [
      { ...buildContractCall(AAVE_V4_SPOKE, "0x12345678", BigInt(1)), anyCaller: true },
      buildContractCall(AAVE_V4_SPOKE, "0x12345678"),
    ];
    const { txs } = await send("metamask", calls);
    expect(txs.map((t) => t.to)).toEqual([AAVE_V4_SPOKE, AAVE_V4_SPOKE]);
  });

  it("sender-independent calls (ETH swap + ETH fee) still go as one Multicall3 transaction", async () => {
    const router = "0x2626664c2603336E57B271c5C0b26F421741e481";
    const treasury = "0x2222222222222222222222222222222222222222";
    const calls = [
      { ...buildContractCall(router, "0x12345678", BigInt(990)), anyCaller: true },
      buildNativeTransferCall(treasury, BigInt(10)),
    ];
    const { txs } = await send("injected", calls);
    expect(txs).toHaveLength(1);
    expect(txs[0].to).toBe(MULTICALL3_ADDRESS);
    expect(BigInt(txs[0].value)).toBe(BigInt(1000));
    expect(hasBuilderSuffix(txs[0].data)).toBe(true);
    const { args } = decodeFunctionData({
      abi: parseAbi([
        "function aggregate3Value((address target, bool allowFailure, uint256 value, bytes callData)[] calls) payable",
      ]),
      data: stripBuilderSuffix(txs[0].data),
    });
    expect(args[0].map((c) => c.target)).toEqual([router, treasury]);
    expect(args[0].every((c) => !c.allowFailure)).toBe(true);
  });

  it("smart wallets still send the whole batch through wallet_sendCalls", async () => {
    const calls = supplyAndLock(true);
    const { txs, batches } = await send("coinbase", calls);
    expect(txs).toHaveLength(0);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.map((c) => c.to)).toEqual(calls.map((c) => c.to));
  });

  it("the Coinbase extension's plain account (no batches) gets the browser-wallet path, not wallet_sendCalls", async () => {
    const { txs, batches } = await send("coinbase", supplyAndLock(true), false);
    expect(batches).toHaveLength(0);
    expect(txs.length).toBeGreaterThan(0);
  });
});
