import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeEventTopics, type Log } from "viem";
import { orderBookAbi } from "@/src/lib/limitOrders/abi";
import { createdPlanId } from "@/src/lib/limitOrders/createdPlanId";

const BOOK = "0x080D52b060A467aE63d7d2cC7178dc6B1A3DB29D";
const OWNER = "0x1111111111111111111111111111111111111111";
const STOCK = "0xb20000000000000000000078ee7ce2fe4908108c";

const created = (address: string, owner: string, id: bigint) =>
  ({
    address,
    topics: encodeEventTopics({ abi: orderBookAbi, eventName: "DcaCreated", args: { id, owner: owner as `0x${string}`, stockToken: STOCK } }),
    data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [BigInt(10), BigInt(4), BigInt(597_600), BigInt(0)]),
  }) as unknown as Log;

describe("createdPlanId", () => {
  it("finds this wallet's new plan among a transaction's logs", () => {
    const logs = [created(BOOK, "0x2222222222222222222222222222222222222222", BigInt(7)), created(BOOK, OWNER, BigInt(8))];
    expect(createdPlanId(logs, BOOK, OWNER)).toBe("8");
  });

  it("ignores another contract's look-alike event and empty logs", () => {
    expect(createdPlanId([created("0x3333333333333333333333333333333333333333", OWNER, BigInt(9))], BOOK, OWNER)).toBeNull();
    expect(createdPlanId([], BOOK, OWNER)).toBeNull();
  });
});
