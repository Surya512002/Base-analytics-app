import { describe, expect, it } from "vitest";
import { pushFeeSplitCalls } from "@/hooks/wallet/useAppTransactions";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { splitInviteFee, stockInviteLink, validInviter } from "@/lib/referral/stock-invite";
import { matchInvitePayments, type AssetTransfer } from "@/lib/referral/invite-earnings";
import type { ContractCall } from "@/lib/utils/tx";

const TRADER = "0x2222222222222222222222222222222222222222" as const;
const FRIEND = "0x3333333333333333333333333333333333333333";
const STOCK = "0xb20000000000000000000078ee7ce2fe4908108c" as const;

describe("invite share of a stock trade's fee", () => {
  it("pays the inviter half of the fee and the treasury the rest, exactly the fee in total", () => {
    for (const fee of [BigInt(1000), BigInt(1001), BigInt(1)]) {
      const s = splitInviteFee(fee);
      expect(s.inviter + s.treasury).toBe(fee);
      expect(s.treasury - s.inviter <= BigInt(1)).toBe(true);
    }
  });

  it("sends two ETH transfers on a buy paid in ETH", () => {
    const calls: ContractCall[] = [];
    pushFeeSplitCalls(calls, BigInt(1000), { native: true, token: STOCK, creator: null, payer: TRADER, inviter: FRIEND });
    expect(calls.map((c) => [c.to.toLowerCase(), c.value])).toEqual([
      [LAUNCHPAD_TREASURY.toLowerCase(), BigInt(500)],
      [FRIEND, BigInt(500)],
    ]);
  });

  it("sends two stock transfers on a sale", () => {
    const calls: ContractCall[] = [];
    pushFeeSplitCalls(calls, BigInt(1000), { native: false, token: STOCK, creator: null, payer: TRADER, inviter: FRIEND });
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.to.toLowerCase() === STOCK)).toBe(true);
    expect(calls[1].data.toLowerCase()).toContain(FRIEND.slice(2));
  });

  it("keeps the whole fee for the treasury with no inviter, a bad one, or the trader as their own inviter", () => {
    for (const inviter of [null, "abc", "0x0000000000000000000000000000000000000000", TRADER, LAUNCHPAD_TREASURY]) {
      const calls: ContractCall[] = [];
      pushFeeSplitCalls(calls, BigInt(1000), { native: true, token: STOCK, creator: null, payer: TRADER, inviter });
      expect(calls).toHaveLength(1);
      expect(calls[0].to.toLowerCase()).toBe(LAUNCHPAD_TREASURY.toLowerCase());
    }
    expect(validInviter(FRIEND.toUpperCase().replace("0X", "0x"), TRADER)).toBe(FRIEND);
  });

  it("makes a link that brings a friend in with this wallet as inviter", () => {
    expect(stockInviteLink("https://x.app/", "0xaBCdEf0000000000000000000000000000000001")).toBe("https://x.app/?ref=0xabcdef0000000000000000000000000000000001");
  });
});

describe("invite earnings from transfers on Base", () => {
  const t = (o: Partial<AssetTransfer> & { to: string; value: number; block: number }): AssetTransfer => ({
    hash: o.hash ?? `0x${o.block}`,
    from: o.from ?? TRADER,
    to: o.to,
    blockNum: `0x${o.block.toString(16)}`,
    asset: o.asset ?? "USDC",
    rawContract: { address: o.rawContract?.address ?? "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", value: `0x${o.value.toString(16)}`, decimal: "0x6" },
    metadata: { blockTimestamp: "2026-12-08T00:00:00Z" },
  });

  it("counts only payments with an equal treasury payment from the same wallet in the same trade", () => {
    const toFriend = [
      t({ to: FRIEND, value: 500, block: 100 }), // invite fee
      t({ to: FRIEND, value: 501, block: 200 }), // rounding: treasury got 502
      t({ to: FRIEND, value: 2_000_000, block: 300 }), // a plain $2 payment, no treasury half
      t({ to: FRIEND, value: 700, block: 400 }), // treasury half came far too late
      t({ to: FRIEND, value: 900, block: 500, from: "0x4444444444444444444444444444444444444444" }), // treasury half came from someone else
    ];
    const toTreasury = [
      t({ to: LAUNCHPAD_TREASURY, value: 500, block: 100 }),
      t({ to: LAUNCHPAD_TREASURY, value: 502, block: 201 }),
      t({ to: LAUNCHPAD_TREASURY, value: 700, block: 4000 }),
      t({ to: LAUNCHPAD_TREASURY, value: 900, block: 500 }),
    ];
    const got = matchInvitePayments(toFriend, toTreasury);
    expect(got.map((p) => p.amount)).toEqual([0.0005, 0.000501]);
  });

  it("ignores tokens a fee is never paid in, like airdrop spam sent to the treasury and the wallet at once", () => {
    const spam = { address: "0x1d44c352d382d631bcf9a1e409cd86d3a8083e42", value: null, decimal: null };
    expect(matchInvitePayments([t({ to: FRIEND, value: 15, block: 9, rawContract: spam })], [t({ to: LAUNCHPAD_TREASURY, value: 15, block: 9, rawContract: spam })])).toHaveLength(0);
    const stock = { address: STOCK, value: null, decimal: null };
    expect(matchInvitePayments([t({ to: FRIEND, value: 15, block: 9, rawContract: stock })], [t({ to: LAUNCHPAD_TREASURY, value: 15, block: 9, rawContract: stock })])).toHaveLength(1);
  });

  it("does not pair one treasury payment with two invite payments", () => {
    const toFriend = [t({ to: FRIEND, value: 500, block: 100, hash: "0xa" }), t({ to: FRIEND, value: 500, block: 101, hash: "0xb" })];
    expect(matchInvitePayments(toFriend, [t({ to: LAUNCHPAD_TREASURY, value: 500, block: 100 })])).toHaveLength(1);
  });

  it("never counts the treasury's own fees as invite fees", () => {
    const fee = t({ to: LAUNCHPAD_TREASURY, value: 500, block: 100 });
    expect(matchInvitePayments([fee], [fee])).toHaveLength(0);
  });
});
