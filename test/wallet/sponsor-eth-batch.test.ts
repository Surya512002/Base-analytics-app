import { expect, it, vi } from "vitest";

vi.mock("@/lib/constants/env", async (orig) => ({ ...(await orig<object>()), PAYMASTER_URL: "https://sponsor.example" }));
vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({ getTransactionReceipt: async () => ({}), waitForTransactionReceipt: async () => ({ status: "success" }) }),
  withRpcRetry: (fn: () => unknown) => fn(),
}));

import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { buildContractCall, buildNativeTransferCall } from "@/lib/utils/tx";

const USER = "0x1111111111111111111111111111111111111111" as const;
const ROUTER = "0x9Ee35Bf1bd69a03c6F0393582030fCe8Bb93D418" as const;
const TREASURY = "0xB4BD7D410543cB27f42c562ab3fF5DC12fBDd42F" as const;

async function sentCaps(calls: Parameters<typeof sendAppTransactions>[2]) {
  const sent: Array<Record<string, unknown>> = [];
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      if (method === "eth_chainId") return "0x2105";
      if (method === "eth_accounts") return [USER];
      if (method === "wallet_getCapabilities") return { "0x2105": { atomic: { status: "supported" }, paymasterService: { supported: true } } };
      if (method === "wallet_sendCalls") {
        sent.push((params![0] as { capabilities: Record<string, unknown> }).capabilities);
        throw Object.assign(new Error("stop"), { code: 4001 });
      }
      return null;
    },
  };
  await sendAppTransactions("baseAccount", USER, calls, { provider }).catch(() => {});
  return sent;
}

it("a trade paid in ETH goes without the sponsor; a USDC trade still asks it", async () => {
  const ethBuy = await sentCaps([buildContractCall(ROUTER, "0xa026383e", BigInt(1000)), buildNativeTransferCall(TREASURY, BigInt(1))]);
  expect(ethBuy).toHaveLength(1);
  expect(ethBuy[0]!.paymasterService).toBeUndefined();

  const usdcBuy = await sentCaps([buildContractCall(ROUTER, "0xa026383e"), buildContractCall(ROUTER, "0xa9059cbb")]);
  expect(usdcBuy[0]!.paymasterService).toEqual({ url: "https://sponsor.example" });
});
