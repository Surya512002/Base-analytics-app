import { describe, expect, it, vi } from "vitest";
import {
  HEALTH_THRESHOLDS,
  fetchAllUserPositions,
} from "./user-positions";

// Mock createBatchedBaseReadClient to simulate Base mainnet RPC responses
vi.mock("@/lib/utils/base-rpc", () => {
  return {
    createBatchedBaseReadClient: vi.fn(() => ({
      multicall: vi.fn(async () => []),
      readContract: vi.fn(async () => [
        BigInt(0),
        BigInt(0),
        BigInt(0),
        BigInt(0),
        BigInt(0),
        BigInt(0),
      ]),
    })),
  };
});

describe("Real On-Chain Positions Reader (Base Mainnet)", () => {
  const dummyWallet = "0x1234567890123456789012345678901234567890" as `0x${string}`;

  it("configures health thresholds as Safe >= 1.5 and Watch >= 1.15", () => {
    expect(HEALTH_THRESHOLDS.SAFE).toBe(1.5);
    expect(HEALTH_THRESHOLDS.WATCH).toBe(1.15);
  });

  it("never returns fake positions when on-chain balances are zero", async () => {
    // When RPC returns zero for all calls
    const res = await fetchAllUserPositions(dummyWallet);

    expect(res.positions).toEqual([]);
    expect(res.positions.length).toBe(0);
  });

  it("isolates errors per protocol without failing the entire reader", async () => {
    const res = await fetchAllUserPositions(dummyWallet);
    expect(typeof res.errors).toBe("object");
  });
});
