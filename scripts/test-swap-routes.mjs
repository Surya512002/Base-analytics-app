#!/usr/bin/env node
/**
 * Smoke-test swap quote routes (direct DEX + 0x aggregator).
 *
 * Usage:
 *   npm run test:swap-routes
 *   NEXT_PUBLIC_APP_URL=https://base-analytics-app.vercel.app npm run test:swap-routes
 *
 * Loads NEXT_PUBLIC_APP_URL and ZEROX_API_KEY from .env.local when present.
 * Requires the app running locally (npm run dev) OR a deployed URL — not the
 * placeholder https://your-app.vercel.app
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dir = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dir, "..");

function loadEnvFile(name) {
  const path = resolve(root, name);
  if (!existsSync(path)) return;
  try {
    const raw = readFileSync(path, "utf8");
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  } catch {
    /* ignore */
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env");

const PLACEHOLDER_HOSTS = ["your-app.vercel.app", "example.com"];
const DEFAULT_PROD = "https://base-analytics-app.vercel.app";
const USE_LOCAL = process.argv.includes("--local");

function resolveBaseUrl() {
  if (process.env.SWAP_ROUTES_URL?.trim()) {
    return process.env.SWAP_ROUTES_URL.trim().replace(/\/$/, "");
  }
  if (USE_LOCAL) {
    return "http://127.0.0.1:3000";
  }
  const fromEnv = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (fromEnv && !fromEnv.includes("localhost") && !fromEnv.includes("127.0.0.1")) {
    const host = new URL(fromEnv).hostname;
    if (!PLACEHOLDER_HOSTS.some((h) => host.includes(h))) {
      return fromEnv.replace(/\/$/, "");
    }
  }
  return DEFAULT_PROD.replace(/\/$/, "");
}

const BASE = resolveBaseUrl();
/** The live check runs from GitHub machines in the US, which the app blocks; this key lets its API calls through. */
const HEADERS = process.env.LIVE_CHECK_TOKEN ? { authorization: `Bearer ${process.env.LIVE_CHECK_TOKEN}` } : {};

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** Brett on Base — liquid on multiple DEXes. */
const SAMPLE_TOKEN = "0x532f27101965dd16442E59d40670FaF5eBB142E4";
/** AERO — the reference token for Aerodrome's Slipstream (CL) pools. */
const SLIPSTREAM_TOKEN = "0x940181a94A35A4569E4529A3CDfB74e38FD98631";
const WETH = "0x4200000000000000000000000000000000000006";
/** NVDAc — a deep Coinbase stock. Stocks have 8 decimals, which is where past bugs hid. */
const STOCK = "0xb20000000000000000000078ee7ce2fE4908108C";

/**
 * `value` cases are also checked for sense: what you get, in dollars, must be close to what you pay.
 * That caught nothing before; it would have caught a stock sale read with 18 decimals, and $1 of stock
 * quoted as $1,490 of ETH.
 */
const CASES = [
  { name: "ETH → stock", value: { pay: ["eth", 0.002], get: ["stock", 8] }, params: { token: STOCK, direction: "buy", amount: "0.002", decimals: "8", slippageBps: "100", dex: "auto", payAsset: "eth" } },
  { name: "stock → ETH", value: { pay: ["stock", 0.03], get: ["eth", 18] }, params: { token: STOCK, direction: "sell", amount: "0.03", decimals: "8", slippageBps: "100", dex: "auto", receiveAsset: "eth" } },
  { name: "USDC → stock", value: { pay: ["usdc", 5], get: ["stock", 8] }, params: { token: STOCK, direction: "buy", amount: "5", decimals: "8", slippageBps: "100", dex: "auto", payAsset: "usdc", includeAggregator: "1" } },
  { name: "stock → USDC", value: { pay: ["stock", 0.03], get: ["usdc", 6] }, params: { token: STOCK, direction: "sell", amount: "0.03", decimals: "8", slippageBps: "100", dex: "auto", receiveAsset: "usdc", includeAggregator: "1" } },
  {
    name: "ETH → token (auto)",
    params: {
      token: SAMPLE_TOKEN,
      direction: "buy",
      amount: "0.001",
      decimals: "18",
      slippageBps: "100",
      dex: "auto",
      payAsset: "eth",
      includeAggregator: "1",
    },
  },
  {
    name: "USDC → token (aggregator)",
    params: {
      token: SAMPLE_TOKEN,
      direction: "buy",
      amount: "5",
      decimals: "18",
      slippageBps: "100",
      dex: "auto",
      payAsset: "usdc",
      includeAggregator: "1",
    },
  },
  {
    name: "Token → USDC (aggregator sell)",
    params: {
      token: SAMPLE_TOKEN,
      direction: "sell",
      amount: "1000",
      decimals: "18",
      slippageBps: "100",
      dex: "auto",
      receiveAsset: "usdc",
      includeAggregator: "1",
    },
  },
  {
    name: "Uniswap V3 direct",
    params: {
      token: USDC,
      direction: "buy",
      amount: "0.01",
      decimals: "6",
      slippageBps: "100",
      dex: "uniswap",
      payAsset: "eth",
    },
  },
  {
    name: "Aerodrome direct",
    params: {
      token: SLIPSTREAM_TOKEN,
      direction: "buy",
      amount: "0.001",
      decimals: "18",
      slippageBps: "100",
      dex: "aerodrome",
      payAsset: "eth",
    },
  },
  {
    name: "Slipstream direct",
    params: {
      token: SLIPSTREAM_TOKEN,
      direction: "buy",
      amount: "0.001",
      decimals: "18",
      slippageBps: "100",
      dex: "slipstream",
      payAsset: "eth",
    },
  },
  {
    name: "token → ETH sell (direct)",
    params: {
      token: SLIPSTREAM_TOKEN,
      direction: "sell",
      amount: "10",
      decimals: "18",
      slippageBps: "100",
      dex: "auto",
      receiveAsset: "eth",
    },
  },
  {
    name: "Token → token (0x)",
    params: {
      token: SAMPLE_TOKEN,
      direction: "sell",
      amount: "500",
      decimals: "18",
      slippageBps: "100",
      dex: "auto",
      receiveAsset: "token",
      receiveToken: USDC,
      includeAggregator: "1",
    },
  },
];

async function preflight() {
  const url = `${BASE}/api/launchpad/status`;
  try {
    const res = await fetch(url, { cache: "no-store", headers: HEADERS, signal: AbortSignal.timeout(12_000) });
    const ct = res.headers.get("content-type") || "";
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    if (!ct.includes("application/json")) {
      const snippet = (await res.text()).slice(0, 80);
      throw new Error(
        `Expected JSON from API but got HTML/text. Is ${BASE} your deployed app?\n  ${snippet}…`
      );
    }
    return true;
  } catch (e) {
    if (BASE.includes("localhost") || BASE.includes("127.0.0.1")) {
      throw new Error(
        `Cannot reach ${BASE} — start the dev server first:\n  npm run dev\n\n` +
          `Or test production:\n  NEXT_PUBLIC_APP_URL=${DEFAULT_PROD} npm run test:swap-routes\n\n` +
          `Original: ${e instanceof Error ? e.message : e}`
      );
    }
    throw e;
  }
}

/** Accepted gap between dollars in and dollars out: fees, impact on $5 and price-feed lag stay well inside. */
const VALUE_BAND = [0.85, 1.15];
/** The app's price may lag DexScreener's own by a minute; more than this means a stale copy. */
const PRICE_DRIFT_MAX = 0.03;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** USD price from DexScreener directly (not through the app): the deepest Base pool where the token is the base. */
async function dexScreenerUsd(token) {
  const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${token}`, { signal: AbortSignal.timeout(15_000) });
  const d = await res.json();
  const pairs = (d.pairs ?? []).filter((p) => p.chainId === "base" && p.baseToken?.address?.toLowerCase() === token.toLowerCase());
  pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
  const px = Number(pairs[0]?.priceUsd);
  if (!(px > 0)) throw new Error(`no DexScreener price for ${token}`);
  return px;
}

async function quoteOnce(testCase) {
  const qs = new URLSearchParams(testCase.params);
  const res = await fetch(`${BASE}/api/launchpad/quote?${qs}`, { cache: "no-store", headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) throw new Error(`non-JSON response: ${(await res.text()).slice(0, 60)}`);
  return res.json();
}

/** "pass" | "fail" | "skip" (needs the 0x key, which only the deployed server has). Retries: public nodes throttle. */
async function runCase(testCase, usd) {
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const data = await quoteOnce(testCase);
      if (!data.hasLiquidity) {
        // From a US machine (the hourly live check) stock quotes must be refused: that is the region rule working.
        // The quote maths for stocks is tested on every PR against a local build, where no region applies.
        if (testCase.value && process.env.LIVE_CHECK_TOKEN && /not available in your region/i.test(data.error ?? "")) {
          console.log("✓", testCase.name, "| refused for this region, as it should be");
          return "pass";
        }
        if (data.aggregatorConfigured === false && testCase.params.includeAggregator) {
          console.log("–", testCase.name, "| skipped: needs ZEROX_API_KEY on the server");
          return "skip";
        }
        last = `no liquidity${data.error ? `: ${data.error}` : ""}`;
      } else if (testCase.value) {
        const { pay, get } = testCase.value;
        const usdIn = pay[1] * usd[pay[0]];
        const usdOut = (Number(data.amountOut) / 10 ** get[1]) * usd[get[0]];
        const ratio = usdOut / usdIn;
        const sane = ratio >= VALUE_BAND[0] && ratio <= VALUE_BAND[1];
        console.log(sane ? "✓" : "✗", testCase.name, `| dex: ${data.dex ?? "—"} | pay $${usdIn.toFixed(2)} → get $${usdOut.toFixed(2)} (${(ratio * 100).toFixed(1)}%)`);
        return sane ? "pass" : "fail"; // a wrong amount is not throttling: no retry
      } else {
        console.log("✓", testCase.name, "| dex:", data.dex ?? "—", "| out:", data.amountOut);
        return "pass";
      }
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
    if (attempt < 3) await sleep(3000 * attempt);
  }
  console.log("✗", testCase.name, "|", last);
  return "fail";
}

/** The app's own price for the stock must match DexScreener's: a stale cached copy once showed a day-old price. */
async function checkPriceFresh(stockUsd) {
  const res = await fetch(`${BASE}/api/launchpad/token/${STOCK}`, { cache: "no-store", headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  const d = await res.json();
  const pairs = (d.pairs ?? []).filter((p) => p.baseToken?.address?.toLowerCase() === STOCK.toLowerCase());
  pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
  const appUsd = Number(pairs[0]?.priceUsd);
  const drift = Math.abs(appUsd / stockUsd - 1);
  const ok = appUsd > 0 && drift <= PRICE_DRIFT_MAX;
  console.log(ok ? "✓" : "✗", `App stock price $${appUsd} vs DexScreener $${stockUsd} (${(drift * 100).toFixed(1)}% apart)`);
  return ok;
}

async function main() {
  console.log(`Testing swap quotes against ${BASE}\n`);

  try {
    await preflight();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }

  if (!process.env.ZEROX_API_KEY) {
    console.log("Note: ZEROX_API_KEY not loaded — aggregator-only cases are skipped unless the server has it.\n");
  }

  const [eth, stock] = await Promise.all([dexScreenerUsd(WETH), dexScreenerUsd(STOCK)]);
  const usd = { eth, stock, usdc: 1 };

  const results = [];
  for (const c of CASES) results.push(await runCase(c, usd));
  results.push((await checkPriceFresh(stock)) ? "pass" : "fail");

  const count = (r) => results.filter((x) => x === r).length;
  console.log(`\n${count("pass")} passed, ${count("fail")} failed, ${count("skip")} skipped.`);
  process.exit(count("fail") > 0 ? 1 : 0);
}

void main();
