import { afterEach, describe, expect, it } from "vitest";
import { clearTxDebug, describe as show, txDebug, txDebugLines, withTxDebug } from "./tx-debug";

const store = new Map<string, string>();
const setUrl = (search: string) => {
  (globalThis as { window?: unknown }).window = { location: { search } };
  (globalThis as { sessionStorage?: unknown }).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  (globalThis as { localStorage?: unknown }).localStorage = { removeItem: () => {} };
};

afterEach(() => {
  clearTxDebug();
  store.clear();
  delete (globalThis as { window?: unknown }).window;
});

describe("wallet debug mode", () => {
  it("records nothing unless ?debug=wallet was opened, and stops on ?debug=off", () => {
    setUrl("");
    txDebug("x");
    expect(txDebugLines()).toHaveLength(0);
    setUrl("?debug=wallet");
    txDebug("x");
    setUrl(""); // stays on after leaving the page
    txDebug("y");
    expect(txDebugLines().map((l) => l.text)).toEqual(["x", "y"]);
    setUrl("?debug=off");
    txDebug("z");
    expect(txDebugLines()).toHaveLength(2);
  });

  it("logs the wallet's request and its raw error, every field, and passes the error on", async () => {
    setUrl("?debug=wallet");
    const err = Object.assign(new Error("Error generating transaction"), { code: -32603, data: { reason: "IG" } });
    const provider = withTxDebug({ request: async (_args: { method: string; params?: unknown[] }) => { throw err; }, isCoinbaseWallet: true });
    await expect(provider.request({ method: "wallet_sendCalls", params: [{ capabilities: { paymasterService: { url: "https://api.example.org/rpc/v1/base/SECRET" } } }] })).rejects.toBe(err);
    expect((provider as { isCoinbaseWallet?: boolean }).isCoinbaseWallet).toBe(true);
    const log = txDebugLines().map((l) => l.text).join("\n");
    expect(log).toContain("→ wallet_sendCalls");
    expect(log).toContain("api.example.org/…");
    expect(log).not.toContain("SECRET");
    expect(log).toContain('"code":-32603');
    expect(log).toContain('"reason":"IG"');
  });

  it("cuts long calldata and prints bigints", () => {
    expect(show({ data: `0x${"ab".repeat(100)}`, gas: BigInt(1_500_000) })).toBe('{"data":"0xabababab…(100 bytes)","gas":"1500000"}');
  });
});
