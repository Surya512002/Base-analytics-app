import { describe, expect, it } from "vitest";
import { costBasis, type Transfer } from "@/lib/stocks/cost-basis";
import { historyCsv, tradeHistory } from "@/lib/stocks/trade-history";

const W = "0xwallet";
const rules = { wallet: W, usdc: "0xusdc", treasury: "0xfee", custody: [], isStock: (t: string) => t === "0xaaa" };
let n = 0;
const t = (hash: string, token: string, from: string, to: string, amount: number): Transfer => ({ hash, block: ++n, logIndex: n, token, from, to, amount, time: "2026-12-01T00:00:00.000Z" });

describe("tradeHistory", () => {
  const history = tradeHistory(
    costBasis(
      [
        t("buy", "0xusdc", W, "0xpool", 100), t("buy", "0xaaa", "0xpool", W, 1),
        t("sell", "0xaaa", W, "0xpool", 0.5), t("sell", "0xusdc", "0xpool", W, 70),
        t("gift", "0xaaa", "0xfriend", W, 2),
        t("mixed", "0xaaa", W, "0xpool", 1), t("mixed", "0xusdc", "0xpool", W, 130),
      ],
      rules
    ),
    () => "AAAc"
  );

  it("counts a sale's profit only when the cost of all of it is known", () => {
    expect(history.rows.map((r) => r.side)).toEqual(["sell", "in", "sell", "buy"]);
    expect(history.realizedUsd).toBeCloseTo(20);
    expect([history.countedSales, history.uncountedSales]).toEqual([1, 1]);
  });

  it("leaves unknown figures empty in the file", () => {
    const lines = historyCsv(history.rows).split("\r\n");
    expect(lines[2]).toBe("2026-12-01T00:00:00.000Z,Received,AAAc,2.00000000,,,,gift");
    expect(lines[3]).toContain("Sold,AAAc,0.50000000,70.00,140.0000,20.00,sell");
  });
});
