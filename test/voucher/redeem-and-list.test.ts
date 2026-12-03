import { describe, expect, it, vi } from "vitest";
import { hashVoucherSecret } from "@/lib/utils/voucher";
import { VOUCHER_V1_CONTRACT, VOUCHER_V2_CONTRACT } from "@/lib/voucher/voucher-contracts";
import { getBaseStockBySymbol } from "@/lib/stocks/base-stocks";

const CODE = "ABCDE-FGHJK-LMNPQ-RSTUV";
const CREATOR = "0x1111111111111111111111111111111111111111";
const token = getBaseStockBySymbol("SPCXc")!.address;
const batch = [CREATOR, token, BigInt(500000), BigInt(5), BigInt(0), "hi"];
const ZERO_HASH = `0x${"0".repeat(64)}`;

const readContract = vi.fn(async ({ address, functionName }: { address: string; functionName: string }) => {
  if (functionName === "cardSecretHashes") return address === VOUCHER_V1_CONTRACT ? hashVoucherSecret(CODE) : ZERO_HASH;
  if (functionName === "getBatch") return batch;
  if (functionName === "isCardRedeemed") return false;
  if (functionName === "nextBatchId") return BigInt(1);
  throw new Error("no getBatchConfig on v1");
});
const getTransactionReceipt = vi.fn();
const multicall = vi.fn(async () => []);
vi.mock("@/lib/utils/base-rpc", () => ({ createBasePublicClient: () => ({ readContract, multicall, getTransactionReceipt }) }));
vi.mock("@/lib/voucher/batch-store", () => ({
  readStoredBatches: async () => [{ batchId: 9, creator: "0x2222222222222222222222222222222222222222", txHash: "0xabc" }],
}));

describe("preparing a redeem", () => {
  it("builds the call for the contract that holds this card, in the right asset", async () => {
    const { prepareRedeem } = await import("@/lib/voucher/agent-api");
    const r = await prepareRedeem("1-2", CODE.toLowerCase());
    expect(r.valid).toBe(true);
    expect(r.calls[0]!.to).toBe(VOUCHER_V1_CONTRACT);
    expect(r.calls[0]!.to).not.toBe(VOUCHER_V2_CONTRACT);
    expect(r.preview?.asset).toBe("SPCXc");
    expect(r.preview?.amountFormatted).toContain("0.005 SPCXc");
  });

  it("refuses a wrong code and shows no amount", async () => {
    const { prepareRedeem } = await import("@/lib/voucher/agent-api");
    const r = await prepareRedeem("1-2", "AAAAA-AAAAA-AAAAA-AAAAA");
    expect(r.valid).toBe(false);
    expect(r.calls).toEqual([]);
    expect(r.preview).toBeUndefined();
  });
});

describe("listing a creator's batches", () => {
  it("does not look up a receipt for other people's stored deposits", async () => {
    const { listCreatorBatches } = await import("@/lib/voucher/batch-read");
    expect((await listCreatorBatches(CREATOR)).batchCount).toBe(0);
    expect(getTransactionReceipt).not.toHaveBeenCalled();
  });
});
