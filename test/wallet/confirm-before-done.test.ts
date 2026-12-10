import { describe, it, expect, vi, beforeEach } from "vitest";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { buildContractCall } from "@/lib/utils/tx";

type Replace = { reason: "cancelled" | "replaced" | "repriced" };
const chain = vi.hoisted(() => ({
  /** What the chain does with the hash the wallet returned. */
  outcome: { kind: "success" } as
    | { kind: "success"; mined?: string }
    | { kind: "reverted" }
    | { kind: "userOp"; sender: string; ok: boolean }
    | { kind: "never" }
    | { kind: "replaced"; reason: "cancelled" | "replaced" | "repriced" },
  waits: 0,
}));
vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({
    getTransactionReceipt: async () => ({}),
    waitForTransactionReceipt: async (a: { onReplaced?: (r: Replace) => void }) => {
      chain.waits++;
      const o = chain.outcome;
      if (o.kind === "never") throw new Error("timed out");
      if (o.kind === "replaced") a.onReplaced?.({ reason: o.reason });
      if (o.kind === "reverted") return { status: "reverted" };
      if (o.kind === "userOp") {
        const word = (n: number) => String(n).padStart(64, "0");
        return {
          status: "success",
          logs: [{
            address: "0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789",
            topics: ["0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f", `0x${word(1)}`, `0x${o.sender.slice(2).padStart(64, "0")}`, `0x${word(0)}`],
            data: `0x${word(7)}${word(o.ok ? 1 : 0)}${word(100)}${word(100)}`,
          }],
        };
      }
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
      if (method === "wallet_getCapabilities") return { "0x2105": { atomic: { status: "supported" } } }; // smart wallet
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
  it("tells the page to read the wallet again once the chain confirms, and not before a failure", async () => {
    const events: string[] = [];
    vi.stubGlobal("window", { dispatchEvent: (e: Event) => events.push(e.type) });
    try {
      await send("metamask");
      expect(events).toEqual(["base-tx-confirmed"]);
      chain.outcome = { kind: "reverted" };
      await expect(send("metamask")).rejects.toThrow();
      expect(events).toEqual(["base-tx-confirmed"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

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

  it("a smart wallet operation that reverted inside a successful bundle is not a success", async () => {
    chain.outcome = { kind: "userOp", sender: USER, ok: false };
    await expect(send("coinbase")).rejects.toThrow(/reverted/i);
    chain.outcome = { kind: "userOp", sender: USER, ok: true };
    expect(await send("coinbase")).toBe(HASH);
    // Someone else's failed operation in the same bundle says nothing about ours.
    chain.outcome = { kind: "userOp", sender: "0x3333333333333333333333333333333333333333", ok: false };
    expect(await send("coinbase")).toBe(HASH);
  });

  it("a confirmed batch with one reverted receipt is not a success", async () => {
    const provider = {
      request: async ({ method }: { method: string }) => {
        if (method === "eth_chainId") return "0x2105";
        if (method === "eth_accounts") return [USER];
        if (method === "wallet_getCapabilities") return { "0x2105": { atomic: { status: "supported" } } }; // smart wallet
        if (method === "wallet_sendCalls") return { id: "batch-1" };
        if (method === "wallet_getCallsStatus") return { status: 200, receipts: [{ transactionHash: HASH, status: "0x1" }, { transactionHash: SPEED_UP, status: "0x0" }] };
        return null;
      },
    };
    await expect(sendAppTransactions("coinbase", USER, calls, { provider })).rejects.toThrow(/reverted/i);
  });

  it("a sped-up transaction counts, and the hash that mined is the one returned", async () => {
    chain.outcome = { kind: "replaced", reason: "repriced" };
    expect(await send("metamask")).toBe(HASH);
    chain.outcome = { kind: "success", mined: SPEED_UP };
    expect(await send("metamask")).toBe(SPEED_UP);
  });
});
