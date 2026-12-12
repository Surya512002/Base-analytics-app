import { expect, it, vi } from "vitest";

vi.mock("@/lib/constants/env", async (orig) => ({ ...(await orig<object>()), PAYMASTER_URL: "https://sponsor.example" }));
vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({ getTransactionReceipt: async () => ({}), waitForTransactionReceipt: async () => ({ status: "success" }) }),
  withRpcRetry: (fn: () => unknown) => fn(),
}));

import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { buildContractCall, buildNativeTransferCall, STOCK_GAS_GATE, STOCK_SWAP_GAS } from "@/lib/utils/tx";

const USER = "0x1111111111111111111111111111111111111111" as const;
const ROUTER = "0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418" as const;
const TREASURY = "0xB4BD7D410543cB27f42c562ab3fF5DC12fBDd42F" as const;

const sentCalls: unknown[][] = [];
async function sentCaps(calls: Parameters<typeof sendAppTransactions>[2], conn: "baseAccount" | "coinbase" = "baseAccount") {
  const sent: Array<Record<string, unknown>> = [];
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      if (method === "eth_chainId") return "0x2105";
      if (method === "eth_accounts") return [USER];
      if (method === "wallet_getCapabilities") return { "0x2105": { atomic: { status: "supported" }, paymasterService: { supported: true }, gasLimitOverride: { supported: true } } };
      if (method === "wallet_sendCalls") {
        const req = params![0] as { capabilities: Record<string, unknown>; calls: unknown[] };
        sent.push(req.capabilities);
        sentCalls.push(req.calls);
        throw Object.assign(new Error("stop"), { code: 4001 });
      }
      return null;
    },
  };
  await sendAppTransactions(conn, USER, calls, { provider }).catch(() => {});
  return sent;
}

it("a trade paid in ETH goes without the sponsor; a USDC trade still asks it", async () => {
  const ethBuy = await sentCaps([buildContractCall(ROUTER, "0xa026383e", BigInt(1000)), buildNativeTransferCall(TREASURY, BigInt(1))]);
  expect(ethBuy).toHaveLength(1);
  expect(ethBuy[0]!.paymasterService).toBeUndefined();

  const usdcBuy = await sentCaps([buildContractCall(ROUTER, "0xa026383e"), buildContractCall(ROUTER, "0xa9059cbb")]);
  expect(usdcBuy[0]!.paymasterService).toEqual({ url: "https://sponsor.example" });
});

it("Base Account gets a gas gate instead of per-call gas limits on a stock trade; Coinbase Wallet keeps them", async () => {
  const NVDA = "b20000000000000000000078ee7ce2fe4908108c";
  const stockBuy = () => [buildContractCall(ROUTER, `0xa026383e${"0".repeat(24)}${NVDA}`), buildContractCall(ROUTER, "0xa9059cbb")];
  sentCalls.length = 0;
  await sentCaps(stockBuy(), "baseAccount");
  expect(JSON.stringify(sentCalls[0])).not.toMatch(/"gas"|gasLimitOverride/);
  // instead a gas gate (check(1.5M)) goes right before the stock swap, and only there
  const sent = sentCalls[0] as Array<{ to: string; data: string }>;
  expect(sent.map((c) => c.to.toLowerCase())).toEqual([STOCK_GAS_GATE.toLowerCase(), ROUTER.toLowerCase(), ROUTER.toLowerCase()]);
  expect(BigInt(`0x${sent[0]!.data.slice(10, 74)}`)).toBe(STOCK_SWAP_GAS);
  await sentCaps(stockBuy(), "coinbase");
  expect(JSON.stringify(sentCalls.at(-1))).toContain("gasLimitOverride");
});
