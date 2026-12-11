import { describe, expect, it } from "vitest";
import { protocolLogoAddress } from "./protocol-logos";

describe("protocol logos", () => {
  it("matches protocol names as the app writes them", () => {
    expect(protocolLogoAddress("Aerodrome Finance")).toBe("0x940181a94A35A4569E4529A3CDfB74e38FD98631");
    expect(protocolLogoAddress("Aave V4")).toBe(protocolLogoAddress("aave_v4"));
    expect(protocolLogoAddress("Morpho Blue")).toMatch(/^0xBAa5/);
    expect(protocolLogoAddress("Uniswap V3")).toBe(protocolLogoAddress("UNISWAP_V4"));
  });
  it("has no logo for protocols without a token on Base, so initials show", () => {
    expect(protocolLogoAddress("Beefy Finance")).toBeNull();
    expect(protocolLogoAddress("")).toBeNull();
  });
});
