import { describe, expect, it, vi } from "vitest";
import { indexLink, loanStress, stockSellCheck } from "@/app/api/mcp/stock-tools";
import { POST } from "@/app/api/mcp/route";

const quote = vi.fn();
vi.mock("@/app/api/launchpad/quote/route", () => ({ GET: (req: Request) => quote(req) }));
vi.mock("@/lib/stocks/coinbase-api", () => ({
  fetchAllCoinbaseTokenizedStocks: async () => [{ symbol: "NVDAc", underlyingTicker: "NVDA", name: "NVIDIA", address: "0xabc", decimals: 8, category: "Tech" }],
}));

const read = (r: { content: Array<{ text: string }> }) => JSON.parse(r.content[0]!.text);

describe("stock index link", () => {
  it("splits evenly within the rules and returns a link to the copy page", () => {
    const out = read(indexLink({ stocks: ["NVDAc", "AAPLc", "MSFTc", "GOOGLc"].map((symbol) => ({ symbol })) }));
    expect(out.url).toContain("/copy-index?mix=NVDAc-22.5");
    expect(out.rules).toEqual({ maxPct: 25, cashPct: 10 });
  });

  it("refuses a weight over the limit instead of changing it", () => {
    const r = indexLink({ stocks: [{ symbol: "NVDAc", weightPct: 60 }, { symbol: "AAPLc", weightPct: 20 }] });
    expect(r).toHaveProperty("isError", true);
    expect(read(r).error).toContain("above your 25% limit");
  });

  it("refuses unknown, repeated and half-weighted stocks", () => {
    for (const stocks of [[{ symbol: "FAKEc" }, { symbol: "NVDAc" }], [{ symbol: "NVDAc" }, { symbol: "NVDAc" }], [{ symbol: "NVDAc", weightPct: 10 }, { symbol: "AAPLc" }]]) {
      expect(indexLink({ stocks })).toHaveProperty("isError", true);
    }
  });
});

describe("sell check", () => {
  it("quotes as the caller and passes on a region refusal", async () => {
    quote.mockImplementation(async (req: Request) => {
      expect(req.headers.get("x-vercel-ip-country")).toBe("IR");
      return Response.json({ isRestricted: true, error: "Not in your region." }, { status: 403 });
    });
    const r = await stockSellCheck("nvda", { "x-vercel-ip-country": "IR" });
    expect(read(r).error).toBe("Not in your region.");
  });

  it("says it could not read prices rather than guessing", async () => {
    quote.mockResolvedValue(Response.json({ failed: true }));
    expect(read(await stockSellCheck("NVDAc")).error).toMatch(/Couldn't read/);
  });
});

describe("loan stress", () => {
  it("finds the liquidation price", () => {
    expect(read(loanStress({ collateralUsd: 1000, debtUsd: 400, liquidationLtvPct: 80, priceUsd: 100 })).liquidationPriceUsd).toBe(50);
  });
});

describe("tool listing", () => {
  it("offers every tool with a title and annotations", async () => {
    const res = await POST(new Request("http://localhost/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }));
    const tools = JSON.parse((await res.text()).split("data: ")[1]!).result.tools;
    expect(tools).toHaveLength(10);
    for (const t of tools) {
      expect(t.title, t.name).toBeTruthy();
      expect(typeof t.annotations?.readOnlyHint, t.name).toBe("boolean");
    }
  });
});
