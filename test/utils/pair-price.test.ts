import { describe, expect, it } from "vitest";
import { tokenPriceUsd, type PricedPair } from "@/lib/utils/pair-price";

const STOCK = "0xb20000000000000000000078ee7ce2fe4908108c";
const MEME = "0x3333333333333333333333333333333333333333";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const stockPool: PricedPair = { baseToken: { address: STOCK.toLowerCase() }, quoteToken: { address: USDC }, priceUsd: "150", priceNative: "150", liquidity: { usd: 100_000 } };
// A token launched against the stock: bigger pool, and priceUsd is the MEME's price.
const memePool: PricedPair = { baseToken: { address: MEME }, quoteToken: { address: STOCK }, priceUsd: "500", priceNative: "3.3333", liquidity: { usd: 900_000 } };

describe("tokenPriceUsd", () => {
  it("does not take another token's price from a bigger pool where the stock is only the quote", () => {
    expect(tokenPriceUsd([memePool, stockPool], STOCK)).toBe(150);
    expect(tokenPriceUsd([stockPool, memePool], STOCK.toLowerCase())).toBe(150);
  });

  it("converts a pool where the token is the quote when that is the only pool", () => {
    // 500 USD per MEME, 3.3333 stock per MEME: one stock is 150.0015 USD.
    expect(tokenPriceUsd([memePool], STOCK)).toBeCloseTo(150, 0);
  });

  it("returns null rather than a wrong price", () => {
    expect(tokenPriceUsd([], STOCK)).toBeNull();
    expect(tokenPriceUsd(undefined, STOCK)).toBeNull();
    expect(tokenPriceUsd([{ baseToken: { address: MEME }, priceUsd: "2" }], STOCK)).toBeNull();
    expect(tokenPriceUsd([{ ...stockPool, priceUsd: "0" }], STOCK)).toBeNull();
    expect(tokenPriceUsd([{ ...stockPool, priceUsd: "abc" }], STOCK)).toBeNull();
  });
});
