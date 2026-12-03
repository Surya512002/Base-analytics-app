import { describe, expect, it } from "vitest";
import { buyPayWith, isListedStock, stockTradeLabel, USDC_PAY } from "@/lib/swap/quick-trade";

const NVDA = { kind: "token" as const, address: "0xb20000000000000000000078ee7ce2fE4908108C" as `0x${string}`, symbol: "NVDAc", name: "NVIDIA", decimals: 8 };
const FAKE = { ...NVDA, address: "0x1111111111111111111111111111111111111111" as `0x${string}` };
const base = { fromSymbol: "USDC", toSymbol: "NVDAc", amount: 20, payIsDollar: true, fromIsStock: false, toIsStock: true };

describe("quick trade", () => {
  it("pays in USDC only for a listed stock, judged by address", () => {
    expect(isListedStock(NVDA)).toBe(true);
    expect(buyPayWith(NVDA)).toBe(USDC_PAY);
    expect(isListedStock(FAKE)).toBe(false);
    expect(buyPayWith(FAKE)).toBeNull();
    expect(buyPayWith(null)).toBeNull();
  });

  it("words the button by side, with a dollar figure only when paying in dollars", () => {
    expect(stockTradeLabel(base)).toBe("Buy $20 of NVDAc");
    expect(stockTradeLabel({ ...base, fromSymbol: "ETH", amount: 0.01, payIsDollar: false })).toBe("Buy NVDAc");
    expect(stockTradeLabel({ ...base, fromSymbol: "NVDAc", toSymbol: "USDC", fromIsStock: true, toIsStock: false })).toBe("Sell NVDAc");
    expect(stockTradeLabel({ ...base, fromIsStock: true })).toBeNull();
    expect(stockTradeLabel({ ...base, toIsStock: false })).toBeNull();
  });
});
