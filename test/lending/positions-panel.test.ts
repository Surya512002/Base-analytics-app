import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import PositionsPanel from "@/components/lending/PositionsPanel";
import type { UserProtocolPosition } from "@/lib/lending/user-positions";

const row = (over: Partial<UserProtocolPosition>) =>
  ({ id: "a", protocol: "aave_v4", protocolName: "Aave V4", assetSymbol: "USDC", type: "borrowed", suppliedUsd: 0, suppliedFormatted: "0", borrowedUsd: 100, borrowedFormatted: "100 USDC", apy: 0, apr: 4.2, healthFactor: 2, ...over }) as UserProtocolPosition;
const html = (positions: UserProtocolPosition[]) => renderToStaticMarkup(createElement(PositionsPanel, { isConnected: true, positions }));

describe("PositionsPanel", () => {
  it("shows a loan's own rate, and a red net when the loan costs more than is earned", () => {
    const out = html([row({ id: "s", type: "supplied", borrowedUsd: 0, suppliedUsd: 500, apr: 0 }), row({})]);
    expect(out).toContain("4.20% a year");
    expect(out).toMatch(/text-red-500">-1\.05%/);
  });
  it("shows a dash instead of a net when a loan rate is unknown", () => {
    const out = html([row({ id: "s", type: "supplied", borrowedUsd: 0, suppliedUsd: 500, apr: 0 }), row({ apr: 0 })]);
    expect(out).toMatch(/Net APY<\/span><p[^>]*>—</);
  });
});
