import { describe, expect, it, vi } from "vitest";

// A node that always fails, like a rate-limited public RPC.
vi.mock("@/lib/utils/base-rpc", () => ({
  createPublicOnlyBaseClient: () => ({ readContract: () => Promise.reject(new Error("429")) }),
}));

import { fetchErc20Decimals, knownErc20Decimals } from "@/lib/launchpad/erc20-meta";
import { counterDecimalsOf } from "@/components/launchpad/TokenPickerDialog";

const HIMS = "0xB20000000000000000000043a599976181Bcf336";

describe("stock decimals", () => {
  it("are 8 even when the node fails and the caller guessed 18", async () => {
    expect(knownErc20Decimals(HIMS.toLowerCase())).toBe(8);
    expect(await fetchErc20Decimals(HIMS, 18)).toBe(8);
  });

  it("win over a guessed 18 when a stock is the paying token", () => {
    expect(counterDecimalsOf({ kind: "token", address: HIMS, symbol: "HIMSc", decimals: 18 } as never)).toBe(8);
  });

  it("other tokens still fall back when the read fails", async () => {
    expect(knownErc20Decimals("0x4200000000000000000000000000000000000006")).toBeNull();
    expect(await fetchErc20Decimals("0x4200000000000000000000000000000000000006", 18)).toBe(18);
  });
});
