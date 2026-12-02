import { describe, it, expect, vi, beforeEach } from "vitest";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { buildContractCall } from "@/lib/utils/tx";

type Replace = { reason: "cancelled" | "replaced" | "repriced" };
const chain = vi.hoisted(() => ({
  /** What the chain does with the hash the wallet returned. */
  outcome: { kind: "success" } as
    | { kind: "success"; mined?: string }
    | { kind: "reverted" }
    | { kind: "never" }
    | { kind: "replaced"; reason: "cancelled" | "replaced" | "repriced" },
  waits: 0,
}));
vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({
    waitForTransactionReceipt: async (a: { onReplaced?: (r: Replace) => void }) => {
      chain.waits++;
      const o = chain.outcome;
      if (o.kind === "never") throw new Error("timed out");
      if (o.kind === "replaced") a.onReplaced?.({ reason: o.reason });
      if (o.kind === "reverted") return { status: "reverted" };
      return { status: "success", ...(o.kind === "success" && o.mined ? { transactionHash: o.mined } : {}) };
    },
    getTransaction: async () => ({}),
  }),
  withRpcRetry: (fn: () => unknown) => fn(),
}));

const USER = "0x1111111111111111111111111111111111111111";
const HASH = `0x${"a".repeat(64)}`;
const SPEED_UP = `0x${"b".repeat(64)}`;
const calls = [buildContractCall("0x2222222222222222222222222222222222222222", "0x12345678")];

async function send(connType: "metamask" | "coinbase") {
  const provider = {
    request: async ({ method }: { method: string }) => {
      if (method === "eth_chainId") return "0x2105";
      if (method === "eth_accounts") return [USER];
      if (method === "eth_sendTransaction") return HASH;
      if (method === "wallet_sendCalls") return HASH; // a wallet may answer with a bare hash
      return null;
    },
  };
  return sendAppTransactions(connType, USER, calls, { provider });
}

beforeEach(() => {
  chain.outcome = { kind: "success" };
  chain.waits = 0;
});

describe("a send is done only when the chain says so", () => {
  for (const conn of ["metamask", "coinbase"] as const) {
    it(`${conn}: waits for the receipt before returning the hash`, async () => {
      expect(await send(conn)).toBe(HASH);
      expect(chain.waits).toBeGreaterThan(0);
    });

    it(`${conn}: a transaction that reverted is not a success`, async () => {
      chain.outcome = { kind: "reverted" };
      await expect(send(conn)).rejects.toThrow(/reverted/i);
    });

    it(`${conn}: a transaction cancelled in the wallet is not a success, even though a cancel mines`, async () => {
      chain.outcome = { kind: "replaced", reason: "cancelled" };
      await expect(send(conn)).rejects.toThrow(/cancelled in your wallet/i);
    });

    it(`${conn}: a transaction swapped for a different one is not a success`, async () => {
      chain.outcome = { kind: "replaced", reason: "replaced" };
      await expect(send(conn)).rejects.toThrow(/replaced/i);
    });

    it(`${conn}: one that never shows up is reported as unconfirmed, never as done`, async () => {
      chain.outcome = { kind: "never" };
      await expect(send(conn)).rejects.toThrow(/not confirmed yet/i);
    });
  }

  it("a sped-up transaction counts, and the hash that mined is the one returned", async () => {
    chain.outcome = { kind: "replaced", reason: "repriced" };
    expect(await send("metamask")).toBe(HASH);
    chain.outcome = { kind: "success", mined: SPEED_UP };
    expect(await send("metamask")).toBe(SPEED_UP);
  });
});
