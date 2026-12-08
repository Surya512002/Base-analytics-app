import { describe, expect, it } from "vitest";
import { txErrorText } from "@/lib/utils/tx-error-text";
import { weekOf } from "@/lib/referral/invite-board";
import { groupByTopMover, moverMessage, pickMovers } from "@/lib/alerts/stock-movers";
import { profitCardWords, renderProfitCard } from "@/lib/og/share-cards";
import { gainLink } from "@/components/stocks/ShareGain";
import { profitCardData } from "@/lib/og/profit-card-data";

describe("wallet errors in plain words", () => {
  it("says nothing when the person cancelled", () => {
    expect(txErrorText(new Error("User rejected the request."), "Swap failed")).toBeNull();
    expect(txErrorText({ code: 4001, message: "denied" }, "Swap failed")).toBeNull();
  });
  it("still explains a sponsor refusal, which also says 'denied'", () => {
    expect(txErrorText(new Error("paymaster request denied"), "Swap failed")).not.toBeNull();
  });
  it("maps common wallet errors", () => {
    expect(txErrorText(new Error("insufficient funds for gas * price + value"), "x")).toMatch(/Not enough balance/);
    expect(txErrorText(new Error("execution reverted: Too little received"), "x")).toMatch(/price moved/);
    expect(txErrorText(new Error("nonce too low"), "x")).toMatch(/another transaction/);
    expect(txErrorText(new Error("Transaction reverted on Base"), "x")).toMatch(/didn't go through/);
  });
  it("keeps the app's own messages and unknown ones as they are", () => {
    expect(txErrorText(new Error("Transaction was cancelled in your wallet"), "x")).toBe("Transaction was cancelled in your wallet");
    expect(txErrorText(new Error("Sent, but not confirmed yet. Check your wallet activity before trying again."), "x")).toMatch(/^Sent, but/);
    expect(txErrorText("weird", "Swap failed")).toBe("Swap failed");
  });
});

describe("invite board week", () => {
  it("starts on Monday UTC", () => {
    expect(weekOf(new Date("2026-12-08T10:00:00Z"))).toBe("2026-12-07"); // Tuesday
    expect(weekOf(new Date("2026-12-07T00:00:00Z"))).toBe("2026-12-07"); // Monday
    expect(weekOf(new Date("2026-12-13T23:59:59Z"))).toBe("2026-12-07"); // Sunday
  });
});

describe("daily movers", () => {
  const stocks = [
    { token: "0xA", ticker: "NVDA" },
    { token: "0xB", ticker: "TSLA" },
    { token: "0xC", ticker: "AAPL" },
  ];
  const markets = {
    "0xa": { priceChange24h: 4.2, liquidityUsd: 50_000 },
    "0xb": { priceChange24h: -6, liquidityUsd: 50_000 },
    "0xc": { priceChange24h: 9, liquidityUsd: 500 }, // too thin to trust
  };
  it("keeps only big moves in deep pools", () => {
    expect(pickMovers(stocks, markets, 10_000).map((m) => m.ticker)).toEqual(["NVDA", "TSLA"]);
  });
  it("sends each wallet only its biggest mover", () => {
    const movers = pickMovers(stocks, markets, 10_000);
    const held = new Map([
      ["w1", new Set(["0xa", "0xb"])],
      ["w2", new Set(["0xa"])],
      ["w3", new Set(["0xc"])],
    ]);
    const groups = groupByTopMover(movers, held);
    expect(groups.get("0xb")?.wallets).toEqual(["w1"]);
    expect(groups.get("0xa")?.wallets).toEqual(["w2"]);
    expect(groups.size).toBe(2);
    expect(moverMessage(movers[1]!).title).toBe("TSLA −6.0% today");
  });
});

describe("sale and portfolio cards", () => {
  it("words each kind of card", () => {
    expect(profitCardWords({ kind: "sale", ticker: "NVDA", name: "NVIDIA", gainPct: 9 }).heading).toBe("I sold NVDA at a gain");
    expect(profitCardWords({ kind: "portfolio", count: 3, ticker: "stocks", name: "", gainPct: -2 }).heading).toBe("My stock portfolio is down");
    const all = JSON.stringify(renderProfitCard({ kind: "portfolio", count: 3, ticker: "stocks", name: "", gainPct: 6.4, asOf: new Date() }));
    expect(all).toContain("3 tokenized stocks");
    expect(all).not.toMatch(/\$\d/);
  });
  it("links a sale by its transaction", () => {
    expect(gainLink("https://x.app", "0xAB00000000000000000000000000000000000001", "NVDAc", "0xABC")).toBe("https://x.app/gain?ref=0xab00000000000000000000000000000000000001&s=NVDAc&tx=0xabc");
  });
  it("draws nothing for a malformed transaction or a portfolio with a transaction", async () => {
    const w = "0x3333333333333333333333333333333333333333";
    expect(await profitCardData(w, "NVDAc", "0x123")).toBeNull();
    expect(await profitCardData(w, "all", `0x${"1".repeat(64)}`)).toBeNull();
  });
});
