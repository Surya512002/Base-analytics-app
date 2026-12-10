import { describe, expect, it, vi, beforeEach } from "vitest";

const wallet = vi.hoisted(() => ({ caps: null as unknown }));
vi.mock("@/app/connection", () => ({
  getEip1193Provider: async () => ({
    request: async ({ method }: { method: string }) => {
      if (method === "wallet_getCapabilities") {
        if (wallet.caps instanceof Error) throw wallet.caps;
        return wallet.caps;
      }
      return null;
    },
  }),
}));
vi.mock("@/lib/utils/wallet-connection", async (orig) => ({ ...(await orig<object>()), detectMiniAppConnType: async () => null }));
vi.mock("@/lib/constants/env", async (orig) => ({ ...(await orig<object>()), PAYMASTER_URL: "https://sponsor.example" }));

import { walletGetsSponsor } from "@/lib/utils/send-app-tx";

describe("gas sponsor in Coinbase Wallet (mini apps retired)", () => {
  beforeEach(() => {
    wallet.caps = null;
  });

  it("asks Coinbase Wallet and believes a yes for Base", async () => {
    wallet.caps = { "0x2105": { paymasterService: { supported: true }, atomic: { status: "supported" } } };
    expect(await walletGetsSponsor("coinbase", "0x1111111111111111111111111111111111111111")).toBe(true);
  });

  it("says no when the wallet says no, says nothing, or errors", async () => {
    wallet.caps = { "0x2105": { paymasterService: { supported: false } } };
    expect(await walletGetsSponsor("coinbase")).toBe(false);
    wallet.caps = null;
    expect(await walletGetsSponsor("coinbase")).toBe(false);
    wallet.caps = new Error("unsupported");
    expect(await walletGetsSponsor("coinbase")).toBe(false);
    // The extension's plain account can't take a batch, so the sponsor never reaches it.
    wallet.caps = { "0x2105": { paymasterService: { supported: true } } };
    expect(await walletGetsSponsor("coinbase")).toBe(false);
  });

  it("never asks browser wallets, and Base Account is sponsored as before", async () => {
    wallet.caps = { "0x2105": { paymasterService: { supported: true } } };
    expect(await walletGetsSponsor("metamask")).toBe(false);
    expect(await walletGetsSponsor("baseAccount")).toBe(true);
  });
});
