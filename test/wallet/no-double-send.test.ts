import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { buildContractCall, buildNativeTransferCall, buildB20Call, MULTICALL3_ADDRESS, type ContractCall } from "@/lib/utils/tx";
import { B20_FACTORY_ADDRESS } from "@/lib/b20/constants";
import type { ConnectionType } from "@/lib/types/wallet";

const chain = vi.hoisted(() => ({
  receipt: "success" as "success" | "reverted",
  visible: true,
  idOnChain: true,
}));
vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({
    waitForTransactionReceipt: async () => ({ status: chain.receipt }),
    getTransaction: async () => (chain.visible ? {} : null),
    getTransactionReceipt: async () => (chain.idOnChain ? {} : null),
  }),
  withRpcRetry: (fn: () => unknown) => fn(),
}));

const USER = "0x1111111111111111111111111111111111111111";
const TARGET = "0x2222222222222222222222222222222222222222";
const HASH = `0x${"a".repeat(64)}`;
const one = [buildContractCall(TARGET, "0x12345678")];
const two = [...one, buildContractCall(TARGET, "0x87654321")];
const rpcError = (code: number, message: string) => ({ code, message });

type Handlers = Partial<Record<"wallet_sendCalls" | "wallet_getCallsStatus" | "eth_sendTransaction", (n: number, params: unknown[]) => unknown>>;

/** Sends with a stub wallet and a fast-forwarded clock; returns what the wallet was asked to do. */
async function send(connType: ConnectionType, calls: ContractCall[], handlers: Handlers = {}) {
  const asked: string[] = [];
  const defaults: Required<Handlers> = {
    wallet_sendCalls: () => ({ id: "0xbatch" }),
    wallet_getCallsStatus: () => ({ status: 200, receipts: [{ transactionHash: HASH }] }),
    eth_sendTransaction: () => HASH,
  };
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown[] }) => {
      if (method === "eth_chainId") return "0x2105";
      if (method === "eth_accounts") return [USER];
      if (method === "wallet_getCapabilities") return { "0x2105": { atomic: { status: "supported" } } }; // smart wallet
      const handler = { ...defaults, ...handlers }[method as keyof Handlers];
      if (!handler) return null;
      asked.push(method);
      return handler(asked.filter((m) => m === method).length, params ?? []);
    },
  };
  const result = sendAppTransactions(connType, USER, calls, { provider }).then(
    (hash) => ({ hash, error: "" }),
    (e: unknown) => ({ hash: "", error: String((e as { message?: string }).message ?? e) })
  );
  await vi.advanceTimersByTimeAsync(600_000);
  return {
    ...(await result),
    batches: asked.filter((m) => m === "wallet_sendCalls").length,
    txs: asked.filter((m) => m === "eth_sendTransaction").length,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  chain.receipt = "success";
  chain.visible = true;
  chain.idOnChain = true;
});
afterEach(() => vi.useRealTimers());

describe("once the wallet has the request, it is never sent again", () => {
  const afterAcceptance: Array<[string, Handlers]> = [
    ["status stays pending", { wallet_getCallsStatus: () => ({ status: 100 }) }],
    ["status says failed", { wallet_getCallsStatus: () => ({ status: 500 }) }],
    ["status says partly reverted", { wallet_getCallsStatus: () => ({ status: 600 }) }],
    ["status lookup is unsupported", { wallet_getCallsStatus: () => { throw rpcError(-32601, "method not supported"); } }],
    ["reply has no batch id", { wallet_sendCalls: () => ({}) }],
    ["wallet prompt times out", { wallet_sendCalls: () => new Promise(() => {}) }],
    ["unknown error from the wallet", { wallet_sendCalls: () => { throw new Error("connection lost"); } }],
  ];
  for (const [name, handlers] of afterAcceptance) {
    for (const [size, calls] of [["one call", one], ["a batch", two]] as const) {
      it(`${name}, ${size}`, async () => {
        const r = await send("coinbase", calls, handlers);
        expect({ batches: r.batches, txs: r.txs }).toEqual({ batches: 1, txs: 0 });
        expect(r.error).not.toBe("");
        // The screens treat these words as "you cancelled" and would hide that something may be pending.
        expect(r.error).not.toMatch(/reject|denied|cancel|4001/i);
      });
    }
  }

  it("a batch id that is not hex is still followed, not resent", async () => {
    const r = await send("coinbase", two, { wallet_sendCalls: () => "batch-7" });
    expect(r).toMatchObject({ hash: HASH, batches: 1, txs: 0 });
  });

  it("a batch id shaped like a transaction hash is followed through the wallet, not waited on as a transaction", async () => {
    // Coinbase Wallet answers with a 32-byte id that isn't on Base: treating it as a hash failed index buys.
    chain.idOnChain = false;
    const id = `0x${"c".repeat(64)}`;
    const r = await send("coinbase", two, { wallet_sendCalls: () => id });
    expect(r).toMatchObject({ hash: HASH, batches: 1, txs: 0 });
  });

  it("a status lookup that fails once is retried", async () => {
    const r = await send("coinbase", two, {
      wallet_getCallsStatus: (n) => {
        if (n === 1) throw new Error("network error");
        return { status: 200, receipts: [{ transactionHash: HASH }] };
      },
    });
    expect(r).toMatchObject({ hash: HASH, batches: 1, txs: 0 });
  });

  for (const [name, setup, handlers] of [
    ["reverts", () => (chain.receipt = "reverted"), {}],
    ["times out in the wallet", () => {}, { eth_sendTransaction: () => new Promise(() => {}) }],
  ] as const) {
    it(`a Multicall3 swap that ${name} is not sent again call by call`, async () => {
      setup();
      const calls = [{ ...buildContractCall(TARGET, "0x12345678", BigInt(9)), anyCaller: true }, buildNativeTransferCall(TARGET, BigInt(1))];
      const seen: string[] = [];
      const r = await send("metamask", calls, {
        ...handlers,
        ...("eth_sendTransaction" in handlers ? {} : { eth_sendTransaction: (_n: number, p: unknown[]) => (seen.push((p[0] as { to: string }).to), HASH) }),
      });
      expect(r.txs).toBe(1);
      expect(r.error).not.toBe("");
      if (seen.length) expect(seen).toEqual([MULTICALL3_ADDRESS]);
    });
  }

  it("a token launch whose hash never shows up is not launched a second time", async () => {
    chain.visible = false;
    const r = await send("coinbase", [buildB20Call(B20_FACTORY_ADDRESS, "0x12345678")], { wallet_sendCalls: () => HASH });
    expect(r).toMatchObject({ batches: 1, txs: 0 });
    expect(r.error).toMatch(/check your wallet/i);
  });
});

describe("a request the wallet refused still falls back", () => {
  const refusals = [
    rpcError(-32601, "the method wallet_sendCalls does not exist / is not available"),
    rpcError(4200, "The Provider does not support the requested method"),
    rpcError(-32602, "Invalid params"),
    rpcError(5700, "capability not available"),
    new Error("Method not supported"),
  ];
  for (const refusal of refusals) {
    it(`signs one by one after "${refusal.message}"`, async () => {
      const refuse = () => { throw refusal; };
      expect(await send("coinbase", one, { wallet_sendCalls: refuse })).toMatchObject({ hash: HASH, txs: 1 });
      expect(await send("coinbase", two, { wallet_sendCalls: refuse })).toMatchObject({ hash: HASH, txs: 2 });
    });
  }

  it("retries without sponsorship when the paymaster refuses", async () => {
    const r = await send("coinbase", two, {
      wallet_sendCalls: (n) => {
        if (n === 1) throw new Error("paymaster: sponsorship unavailable");
        return { id: "0xbatch" };
      },
    });
    expect(r).toMatchObject({ hash: HASH, batches: 2, txs: 0 });
  });

  it("retries without sponsorship when the sponsor's refusal says \"request denied\"", async () => {
    const r = await send("coinbase", two, {
      wallet_sendCalls: (n) => {
        if (n === 1) throw new Error("request denied - policy rejected: simulation had no valid calls in calldata");
        return { id: "0xbatch" };
      },
    });
    expect(r).toMatchObject({ hash: HASH, batches: 2, txs: 0 });
  });

  it("launches with a plain transaction when wallet_sendCalls is missing", async () => {
    const r = await send("coinbase", [buildB20Call(B20_FACTORY_ADDRESS, "0x12345678")], {
      wallet_sendCalls: () => { throw rpcError(-32601, "method not found"); },
    });
    // The launch, then the builder-code companion call.
    expect(r).toMatchObject({ hash: HASH, txs: 2 });
  });

  for (const refusal of [rpcError(4001, "User rejected the request."), new Error("User rejected the request.")]) {
    it(`asks nothing more after the user says no (${refusal instanceof Error ? "Error" : "plain object"})`, async () => {
      const r = await send("coinbase", two, { wallet_sendCalls: () => { throw refusal; } });
      expect(r).toMatchObject({ batches: 1, txs: 0 });
    });
  }
});
