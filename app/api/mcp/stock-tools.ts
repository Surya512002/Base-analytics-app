/**
 * Read-only stock tools for the MCP server. They reuse the same code and routes as the web app, so the
 * same region rules and rate limits apply, and a number that can't be read is null, never estimated.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { formatUnits } from "viem";
import { z } from "zod";
import { GET as quoteRoute } from "@/app/api/launchpad/quote/route";
import { GET as earnRoute } from "@/app/api/stocks/earn-pools/route";
import { GET as returnsRoute } from "@/app/api/stocks/returns/route";
import { APP_URL_WEB } from "@/lib/constants/env";
import { USDC_DECIMALS } from "@/lib/launchpad/tokens-base";
import { DEFAULT_GAP_BUFFER_PCT, conservativeBorrowLimitUsd, liquidationPriceUsd, maxSurvivableDropPct, runStressSuite } from "@/lib/lending/loan-stress";
import { readChainlinkReference, ageText } from "@/lib/stocks/chainlink-reference";
import { fetchAllCoinbaseTokenizedStocks, type CoinbaseTokenizedStock } from "@/lib/stocks/coinbase-api";
import { checkExit, describeExit } from "@/lib/stocks/exit-check";
import { DEFAULT_INDEX_RULES, MAX_INDEX_STOCKS, MIN_INDEX_STOCKS, checkIndex, fitWeights } from "@/lib/stocks/index-builder";
import { decodeIndex, encodeIndex } from "@/lib/stocks/index-link";
import { computeNavSpread, getEquityMarketStatus } from "@/lib/stocks/nav-tracker";

export const READ_ONLY = { readOnlyHint: true, destructiveHint: false } as const;

type RequestHeaders = Record<string, string | string[] | undefined>;

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const failed = (error: string) => ({ ...json({ error }), isError: true });

/** Call one of our own GET routes as the same caller (country and IP headers carried over). */
function asCaller(path: string, headers: RequestHeaders = {}): Request {
  const h = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) h.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return new Request(new URL(path, APP_URL_WEB), { headers: h });
}

async function findStock(symbol: string): Promise<CoinbaseTokenizedStock | undefined> {
  const wanted = symbol.trim().toLowerCase();
  return (await fetchAllCoinbaseTokenizedStocks()).find(
    (s) => s.symbol.toLowerCase() === wanted || s.underlyingTicker.toLowerCase() === wanted
  );
}

const market = (s: CoinbaseTokenizedStock) => ({
  symbol: s.symbol,
  name: s.name,
  address: s.address,
  dexPriceUsd: s.nav,
  change24hPct: s.change24h,
  volume24hUsd: s.volume24hUsd,
  liquidityUsd: s.liquidityUsd,
});

export async function stockList({ query, limit = 20 }: { query?: string; limit?: number }) {
  const q = query?.trim().toLowerCase();
  const matches = (await fetchAllCoinbaseTokenizedStocks())
    .filter((s) => !q || [s.symbol, s.name, s.underlyingTicker, s.category].some((v) => v.toLowerCase().includes(q)))
    .sort((a, b) => (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1));
  return json({ usStockMarket: getEquityMarketStatus().statusText, total: matches.length, stocks: matches.slice(0, limit).map(market) });
}

export async function stockDetails(symbol: string, headers?: RequestHeaders) {
  const stock = await findStock(symbol);
  if (!stock) return failed(`No tokenized stock called ${symbol}. Use stock_list to find one.`);
  const [reference, returns, earn] = await Promise.all([
    readChainlinkReference(stock.address),
    returnsRoute(asCaller(`/api/stocks/returns?addresses=${stock.address}`, headers))
      .then(async (r) => (r.ok ? ((await r.json()).returns[stock.address.toLowerCase()] ?? null) : null))
      .catch(() => null),
    // null = couldn't read the pools; [] = read them and this stock has none.
    earnRoute(asCaller("/api/stocks/earn-pools", headers))
      .then(async (r) => (r.ok ? ((await r.json()).pools as Array<{ symbol: string }>).filter((p) => p.symbol === stock.symbol) : null))
      .catch(() => null),
  ]);
  const gap = computeNavSpread({ symbol: stock.symbol, name: stock.name, contractAddress: stock.address, dexPriceUsd: stock.nav, oracleNavUsd: reference?.price ?? null });
  return json({
    ...market(stock),
    usStockMarket: gap.marketHoursNote,
    referencePrice: reference ? { usd: reference.price, updated: ageText(reference.updatedAt), dexGapPct: gap.spreadPct } : null,
    returnsPctByDays: returns,
    earnPools: earn,
    appUrl: APP_URL_WEB,
  });
}

export async function stockSellCheck(symbol: string, headers?: RequestHeaders) {
  const stock = await findStock(symbol);
  if (!stock) return failed(`No tokenized stock called ${symbol}. Use stock_list to find one.`);
  let refusal = "";
  try {
    const result = await checkExit(async (tokens) => {
      const qs = new URLSearchParams({
        token: stock.address,
        direction: "sell",
        amount: tokens.toFixed(Math.min(stock.decimals, 8)),
        decimals: String(stock.decimals),
        receiveAsset: "usdc",
        counterDecimals: String(USDC_DECIMALS),
      });
      const res = await quoteRoute(asCaller(`/api/launchpad/quote?${qs}`, headers));
      const q = await res.json();
      if (!res.ok) {
        refusal = q.isRestricted ? q.error : "";
        throw new Error("quote refused");
      }
      if (q.failed) throw new Error("price read failed");
      return q.hasLiquidity ? Number(formatUnits(BigInt(q.amountOut), USDC_DECIMALS)) : null;
    });
    return json({ symbol: stock.symbol, summary: describeExit(result, stock.symbol), result });
  } catch {
    return failed(refusal || "Couldn't read sell prices just now.");
  }
}

export function indexLink(args: { stocks: Array<{ symbol: string; weightPct?: number }>; maxPct?: number; cashPct?: number }) {
  const rules = { maxPct: args.maxPct ?? DEFAULT_INDEX_RULES.maxPct, cashPct: args.cashPct ?? DEFAULT_INDEX_RULES.cashPct };
  const symbols = args.stocks.map((s) => s.symbol.trim());
  if (new Set(symbols).size !== symbols.length) return failed("Each stock can appear only once.");
  const given = args.stocks.filter((s) => s.weightPct !== undefined).length;
  if (given > 0 && given < args.stocks.length) return failed("Give a weight for every stock, or for none to split evenly.");
  const weights = given
    ? Object.fromEntries(args.stocks.map((s) => [s.symbol.trim(), s.weightPct!]))
    : fitWeights(Object.fromEntries(symbols.map((s) => [s, 1])), rules);
  // The amount is chosen in the app, so check everything else against an amount large enough for any weight.
  const issues = checkIndex({ weights, rules, totalUsd: 1_000_000 });
  const blocking = issues.filter((i) => i.level === "block").map((i) => i.text);
  if (blocking.length) return failed(blocking.join(" "));
  const query = encodeIndex({ weights, rules });
  if (!decodeIndex(new URLSearchParams(query))) {
    return failed("Use exact symbols from stock_list (for example NVDAc) and weights with at most two decimals.");
  }
  return json({
    url: `${APP_URL_WEB}/copy-index?${query}`,
    weightsPct: weights,
    rules,
    notes: issues.map((i) => i.text),
    nextStep: "Give the user this link. They review it, choose an amount and sign in their own wallet. Nothing is bought until they do.",
  });
}

export function loanStress(i: { collateralUsd: number; debtUsd: number; liquidationLtvPct: number; priceUsd: number }) {
  const inputs = { ...i, borrowAprPct: null };
  return json({
    liquidationPriceUsd: liquidationPriceUsd(inputs),
    maxSurvivableDropPct: maxSurvivableDropPct(inputs),
    conservativeBorrowLimitUsd: conservativeBorrowLimitUsd(i.collateralUsd, i.liquidationLtvPct),
    conservativeLimitAssumesDropPct: DEFAULT_GAP_BUFFER_PCT,
    scenarios: runStressSuite(inputs),
    note: "Model results from the numbers given, not a prediction or advice.",
  });
}

export function registerStockTools(server: McpServer) {
  const symbol = z.string().max(20).describe('Stock symbol, e.g. "NVDAc" or "NVDA"');

  server.registerTool(
    "stock_list",
    {
      title: "List tokenized stocks on Base",
      description: "Tokenized stocks with live DEX price, 24h change, volume and pool liquidity, most traded first. null means no reading.",
      inputSchema: {
        query: z.string().max(60).optional().describe("Filter by symbol, name or category"),
        limit: z.number().int().min(1).max(50).optional().describe("How many (default 20)"),
      },
      annotations: READ_ONLY,
    },
    async (args) => stockList(args)
  );

  server.registerTool(
    "stock_details",
    {
      title: "Tokenized stock details",
      description: "One stock: DEX price, gap from the Chainlink reference price, US market hours, 7/30/90-day returns and earn pools.",
      inputSchema: { symbol },
      annotations: READ_ONLY,
    },
    async (args, extra) => stockDetails(args.symbol, extra.requestInfo?.headers)
  );

  server.registerTool(
    "stock_sell_check",
    {
      title: "Check how much of a stock could be sold",
      description: "Asks for real sell quotes at growing sizes and reports how much could be sold before the price moves more than 2%. Takes up to a minute.",
      inputSchema: { symbol },
      annotations: READ_ONLY,
    },
    async (args, extra) => stockSellCheck(args.symbol, extra.requestInfo?.headers)
  );

  server.registerTool(
    "stock_index_link",
    {
      title: "Make a stock index link",
      description: "Turn a mix of tokenized stocks into a link the user opens to review and buy the index with their own wallet. Buys nothing.",
      inputSchema: {
        stocks: z
          .array(z.object({ symbol, weightPct: z.number().optional().describe("Percent of the index; omit on all stocks to split evenly") }))
          .min(MIN_INDEX_STOCKS)
          .max(MAX_INDEX_STOCKS),
        maxPct: z.number().min(1).max(100).optional().describe(`Most any one stock may take (default ${DEFAULT_INDEX_RULES.maxPct})`),
        cashPct: z.number().min(0).max(99).optional().describe(`Least kept as USDC (default ${DEFAULT_INDEX_RULES.cashPct})`),
      },
      annotations: READ_ONLY,
    },
    async (args) => indexLink(args)
  );

  server.registerTool(
    "loan_stress_test",
    {
      title: "Stress test a stock-backed loan",
      description: "What happens to a loan if the collateral price falls 10, 20, 35 or 50 percent: health factor, liquidation price and repayment needed.",
      inputSchema: {
        collateralUsd: z.number().positive(),
        debtUsd: z.number().min(0),
        liquidationLtvPct: z.number().min(1).max(99).describe("The market's liquidation threshold, e.g. 77"),
        priceUsd: z.number().positive().describe("Current price of one collateral token"),
      },
      annotations: READ_ONLY,
    },
    async (args) => loanStress(args)
  );
}
