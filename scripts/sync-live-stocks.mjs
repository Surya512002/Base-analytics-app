/**
 * Which tokenized stocks are actually live (minted) on Base.
 * Runs via `npm run stocks:sync` and rewrites lib/stocks/live-stocks.generated.ts.
 *
 * - Coinbase stocks: Coinbase's public list, https://api.coinbase.com/v1/tokenized-stocks.
 *   It only lists stocks with tokens in circulation (total_supply > 0). base.org's registry
 *   also lists stocks Coinbase has deployed but not launched yet; those have zero supply and
 *   cannot be bought, swapped, lent or gifted, so the app hides them until they launch.
 * - Other issuers in the registry (Dinari, Backed, …): live when totalSupply() > 0 onchain.
 *
 * Nothing here is invented: a stock missing from both checks is simply not shown.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { getAddress } from "viem";
import sharp from "sharp";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(__dirname, "../lib/stocks/live-stocks.generated.ts");
const REGISTRY = resolve(__dirname, "../lib/stocks/tokenized-stocks-registry.ts");
const OFFICIAL = resolve(__dirname, "../lib/stocks/base-official-registry.ts");
const LOGOS = resolve(__dirname, "../public/tokens");
const RPC = process.env.BASE_RPC_URL || "https://mainnet.base.org";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every page of Coinbase's list: it returns 100 stocks at a time. */
async function coinbaseTokens() {
  const tokens = [];
  let pageToken = "";
  for (let page = 0; page < 50; page++) {
    const url = new URL("https://api.coinbase.com/v1/tokenized-stocks");
    url.searchParams.set("limit", "100");
    if (pageToken) url.searchParams.set("page_token", pageToken);
    const r = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`Coinbase API ${r.status}`);
    const j = await r.json();
    if (!Array.isArray(j.tokens)) throw new Error("Coinbase API returned no tokens");
    tokens.push(...j.tokens);
    // A token that repeats means paging is not advancing: stop rather than write a partial list.
    if (j.next_page_token && j.next_page_token === pageToken) throw new Error("Coinbase paging did not advance");
    pageToken = j.next_page_token || "";
    if (!pageToken) break;
  }
  if (pageToken) throw new Error("Coinbase list is longer than expected");
  if (tokens.length === 0) throw new Error("Coinbase API returned no tokens");
  if (new Set(tokens.map((t) => t.contract_address)).size !== tokens.length) throw new Error("Coinbase pages overlap");
  return tokens;
}

/** Coinbase stock addresses all start like this; anything else from the API is ignored. */
const B20 = /^0xb2000000[0-9a-f]{32}$/i;

function coinbaseLiveStocks(tokens) {
  return tokens
    .filter((t) => B20.test(t.contract_address) && Number(t.total_supply) > 0)
    .map((t) => ({
      symbol: String(t.symbol),
      name: String(t.name).trim(),
      address: t.contract_address,
      icon: typeof t.icon_url === "string" && t.icon_url.startsWith("https://") ? t.icon_url : "",
    }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/** A stock is "liquid" when its Base DEX pools together hold at least this much. */
const MIN_LIQUIDITY_USD = 10_000;

/** Addresses with enough DEX liquidity to trade in the app, deepest first. */
async function liquidStocks(addresses) {
  const depth = new Map();
  for (let i = 0; i < addresses.length; i += 30) {
    const chunk = addresses.slice(i, i + 30);
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/base/${chunk.join(",")}`, { signal: AbortSignal.timeout(20_000) });
    // A partial list would quietly drop stocks from the app, so stop instead.
    if (!r.ok) throw new Error(`DexScreener ${r.status}`);
    for (const pair of await r.json()) {
      const a = String(pair.baseToken?.address ?? "").toLowerCase();
      depth.set(a, (depth.get(a) ?? 0) + (Number(pair.liquidity?.usd) || 0));
    }
    await sleep(300);
  }
  const liquid = addresses.filter((a) => (depth.get(a.toLowerCase()) ?? 0) >= MIN_LIQUIDITY_USD);
  if (liquid.length === 0) throw new Error("DexScreener showed no liquid stock");
  return liquid.sort((a, b) => depth.get(b.toLowerCase()) - depth.get(a.toLowerCase()));
}


/** A neutral ticker badge for a stock Coinbase gives no icon for. */
const badge = (symbol) => {
  const t = symbol.replace(/c$/, "").toUpperCase().replace(/[^A-Z0-9.]/g, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="64" cy="64" r="62" fill="#0f172a" stroke="#3b82f6" stroke-width="2.5"/><text x="64" y="70" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-weight="900" font-size="${t.length <= 4 ? 36 : 26}">${t}</text></svg>`;
};

/**
 * Adds every Coinbase stock missing from base-official-registry.ts (new listings appear there first,
 * often before any tokens exist), with a 128px logo: Coinbase's icon, or a ticker badge.
 */
async function addNewStocks(tokens) {
  let src = readFileSync(OFFICIAL, "utf8");
  const have = new Set([...src.matchAll(/"(0x[0-9a-fA-F]{40})"/g)].map((m) => m[1].toLowerCase()));
  const add = tokens
    .filter((t) => B20.test(t.contract_address) && !have.has(t.contract_address.toLowerCase()) && /^[A-Za-z0-9.]{1,12}$/.test(t.symbol))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
  for (const t of add) {
    const out = resolve(LOGOS, `${t.contract_address.toLowerCase()}.png`);
    if (existsSync(out)) continue;
    let png = null;
    if (String(t.icon_url).startsWith("https://metadata.coinbase.com/")) {
      try {
        const r = await fetch(t.icon_url, { signal: AbortSignal.timeout(20_000) });
        if (r.ok) png = await sharp(Buffer.from(await r.arrayBuffer())).resize(128, 128, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
      } catch {
        /* badge below */
      }
    }
    writeFileSync(out, png ?? (await sharp(Buffer.from(badge(t.symbol))).png().toBuffer()));
  }
  if (add.length) {
    const day = new Date().toISOString().slice(0, 10);
    const rows = add.map((t) => `  [${JSON.stringify(t.symbol)}, ${JSON.stringify(String(t.name).trim().slice(0, 120))}, "${getAddress(t.contract_address)}"],`).join("\n");
    src = src.replace(/\n\];\s*$/, `\n  // Added ${day} by \`npm run stocks:sync\` from Coinbase's list.\n${rows}\n];\n`);
    writeFileSync(OFFICIAL, src);
  }
  return add.map((t) => t.symbol);
}

/** Addresses in one array of the current generated file, to compare the new run against. */
function previous(name) {
  if (!existsSync(OUT)) return [];
  const m = readFileSync(OUT, "utf8").match(new RegExp(`${name}[^=]*= \\[([\\s\\S]*?)\\];`));
  return m ? [...m[1].matchAll(/"(0x[0-9a-fA-F]{40})"/g)].map((x) => x[1].toLowerCase()) : [];
}

async function totalSupplies(addresses) {
  const out = new Map();
  for (let i = 0; i < addresses.length; i += 8) {
    const chunk = addresses.slice(i, i + 8);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const res = await (
          await fetch(RPC, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(
              chunk.map((to, id) => ({ jsonrpc: "2.0", id, method: "eth_call", params: [{ to, data: "0x18160ddd" }, "latest"] }))
            ),
          })
        ).json();
        if (!Array.isArray(res) || res.some((x) => x.error && x.error.code === -32016) ) throw new Error("rate limited");
        for (const x of res) {
          const ok = typeof x.result === "string" && x.result.length > 2;
          out.set(chunk[x.id].toLowerCase(), ok ? BigInt(x.result) : null);
        }
        break;
      } catch {
        await sleep(1500 * (attempt + 1));
      }
    }
    await sleep(300);
  }
  return out;
}

async function main() {
  const tokens = await coinbaseTokens();
  const added = await addNewStocks(tokens);
  const coinbase = coinbaseLiveStocks(tokens);
  const coinbaseAddrs = new Set(coinbase.map((s) => s.address.toLowerCase()));

  // Non-Coinbase registry entries (anything not at a Coinbase B20 address).
  const src = readFileSync(REGISTRY, "utf8");
  const others = [...src.matchAll(/address:\s*getAddress\("(0x[0-9a-fA-F]{40})"\)/g)]
    .map((m) => m[1])
    .filter((a) => !a.toLowerCase().startsWith("0xb2000000"));
  const supplies = await totalSupplies([...new Set(others)]);
  // A node that fails to answer must not hide a stock that was live last time.
  const wasLive = new Set(previous("OTHER_LIVE_STOCK_ADDRESSES"));
  const otherLive = [...supplies.entries()]
    .filter(([a, v]) => (v != null && v > 0n) || (v == null && wasLive.has(a.toLowerCase())))
    .map(([a]) => a)
    .sort();
  const unknown = [...supplies.entries()].filter(([, v]) => v == null).map(([a]) => a);

  const liquid = await liquidStocks(coinbase.map((s) => s.address));
  // Pools rarely empty all at once; a big drop means a bad read, so keep the old file.
  const before = previous("COINBASE_LIQUID_STOCKS").length;
  if (before && liquid.length < before / 2) throw new Error(`liquid stocks fell from ${before} to ${liquid.length}; not writing`);
  if (coinbase.length < previous("COINBASE_LIVE_STOCKS").length * 0.9) throw new Error("live stock list shrank by over 10%; not writing");
  const readAt = new Date().toISOString().slice(0, 10);
  const body = `/**
 * GENERATED by scripts/sync-live-stocks.mjs (\`npm run stocks:sync\`). Do not edit by hand.
 * Read ${readAt}.
 *
 * Tokenized stocks that are live on Base: tokens actually exist (total supply > 0).
 * Coinbase stocks come from https://api.coinbase.com/v1/tokenized-stocks; other issuers from
 * an onchain totalSupply() check. Everything else in the registry is hidden until it launches.
 */
export const LIVE_STOCKS_READ_AT = "${readAt}";

/** [symbol, name, address, icon] for every Coinbase stock with tokens in circulation. */
export const COINBASE_LIVE_STOCKS: ReadonlyArray<readonly [string, string, \`0x\${string}\`, string]> = [
${coinbase.map((s) => `  [${JSON.stringify(s.symbol)}, ${JSON.stringify(s.name)}, "${s.address}", ${JSON.stringify(s.icon)}],`).join("\n")}
];

/**
 * Lower-case addresses of Coinbase stocks with at least $${MIN_LIQUIDITY_USD.toLocaleString("en-US")} of Base DEX liquidity, deepest
 * first. These are the ones market lists and charts show.
 */
export const COINBASE_LIQUID_STOCKS: readonly string[] = [
${liquid.map((a) => `  "${a.toLowerCase()}",`).join("\n")}
];

/** Lower-case addresses of other issuers' stocks with a non-zero onchain supply. */
export const OTHER_LIVE_STOCK_ADDRESSES: readonly string[] = [
${otherLive.map((a) => `  "${a}",`).join("\n")}
];
`;
  writeFileSync(OUT, body);
  console.log(
    (added.length ? `stocks:sync — added ${added.length} new stocks: ${added.join(" ")}\n` : "") +
      `stocks:sync — ${coinbase.length} live Coinbase stocks (${liquid.length} liquid), ${otherLive.length}/${supplies.size} other issuers live` +
      (unknown.length ? `, ${unknown.length} unreadable (kept as they were last time)` : "")
  );
}

main().catch((e) => {
  console.error("stocks:sync failed:", e.message);
  process.exit(1);
});
