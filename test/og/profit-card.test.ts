import { describe, expect, it } from "vitest";
import { profitCardData } from "@/lib/og/profit-card-data";
import { renderProfitCard } from "@/lib/og/share-cards";
import { gainLink } from "@/components/stocks/ShareGain";

const text = (node: unknown): string => {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join(" ");
  const props = (node as { props?: { children?: unknown } }).props;
  return props ? text(props.children) : "";
};

describe("profit card", () => {
  it("draws nothing for a made-up wallet or stock, before reading anything", async () => {
    expect(await profitCardData("not-a-wallet", "NVDAc")).toBeNull();
    expect(await profitCardData("0x3333333333333333333333333333333333333333", "FAKEc")).toBeNull();
  });

  it("shows the percentage, never an amount, and says it isn't advice", () => {
    const card = renderProfitCard({ ticker: "NVDA", name: "NVIDIA", gainPct: 14.23, asOf: new Date("2026-12-08T10:00:00Z") });
    const up = text(card);
    const all = JSON.stringify(card); // includes the footer's props
    expect(up).toContain("+14.2%");
    expect(up).toContain("I'm up on NVDA");
    expect(all).not.toMatch(/\$\d/);
    expect(all).toContain("Not advice");
    expect(text(renderProfitCard({ ticker: "TSLA", name: "Tesla", gainPct: -3.06, asOf: new Date() }))).toContain("−3.1%");
  });

  it("links to the card page with the sharer as inviter", () => {
    expect(gainLink("https://x.app/", "0xaBCdEf0000000000000000000000000000000001", "NVDAc")).toBe("https://x.app/gain?ref=0xabcdef0000000000000000000000000000000001&s=NVDAc");
  });
});
