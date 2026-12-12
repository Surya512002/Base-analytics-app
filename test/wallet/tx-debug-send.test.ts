import { afterEach, expect, it, vi } from "vitest";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { buildContractCall } from "@/lib/utils/tx";
import { clearTxDebug, txDebugLines } from "@/lib/utils/tx-debug";

vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({ getTransactionReceipt: async () => ({}), waitForTransactionReceipt: async () => ({ status: "success" }) }),
  withRpcRetry: (fn: () => unknown) => fn(),
}));

const USER = "0x1111111111111111111111111111111111111111" as const;
afterEach(() => {
  clearTxDebug();
  delete (globalThis as { window?: unknown }).window;
});

it("in wallet debug mode a refused trade leaves the app's request and the wallet's raw answer in the log", async () => {
  const store = new Map<string, string>();
  (globalThis as { window?: unknown }).window = { location: { search: "?debug=wallet" } };
  (globalThis as { sessionStorage?: unknown }).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  (globalThis as { localStorage?: unknown }).localStorage = { removeItem: () => {} };
  const refusal = Object.assign(new Error("Error generating transaction. Please make sure you have enough funds"), { code: -32603 });
  const provider = {
    request: async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return "0x2105";
      if (method === "eth_accounts") return [USER];
      if (method === "wallet_getCapabilities") return { "0x2105": { atomic: { status: "supported" } } };
      if (method === "wallet_sendCalls") throw refusal;
      return null;
    },
  };
  const swap = buildContractCall("0x2626664c2603336E57B271c5C0b26F421741e481", "0x414bf389", BigInt(5));
  await expect(sendAppTransactions("coinbase", USER, [swap, swap], { provider })).rejects.toThrow();
  const log = txDebugLines().map((l) => l.text).join("\n");
  expect(log).toContain('send {"connType":"coinbase"');
  expect(log).toContain("→ wallet_sendCalls");
  expect(log).toContain("✕ wallet_sendCalls");
  expect(log).toContain("make sure you have enough funds");
  expect(log).toContain('"code":-32603');
});
