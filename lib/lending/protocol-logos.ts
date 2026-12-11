/**
 * A protocol's logo is its token's logo on Base (the brand mark), looked up through TokenLogo.
 * Protocols with no token on Base (Beefy, Makina) fall back to initials.
 */
const PROTOCOL_TOKENS: Array<[RegExp, string]> = [
  [/aerodrome|slipstream/i, "0x940181a94A35A4569E4529A3CDfB74e38FD98631"], // AERO
  [/morpho/i, "0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842"], // MORPHO
  [/aave/i, "0x63706e401c06ac8513145b7687A14804d17f814b"], // AAVE
  [/moonwell/i, "0xA88594D404727625A9437C3f886C7643872296AE"], // WELL
  [/pendle/i, "0xA99F6e6785Da0F5d6fB42495Fe424BCE029Eeb3E"], // PENDLE
  [/uniswap/i, "0xc3De830EA07524a0761646a6a4e4be0e114a3C83"], // UNI
  [/pancake/i, "0x3055913c90Fcc1A6CE9a358911721eEb942013A1"], // CAKE
  [/ipor/i, "0xbd4e5C2f8dE5065993d29A9794E2B7cEfc41437A"], // IPOR
  [/zyfai/i, "0xD080eD3c74a20250a2c9821885203034ACD2D5ae"], // ZFI
  [/superform/i, "0x5b2193fDc451C1f847bE09CA9d13A4Bf60f8c86B"], // UP (Superform)
];

export function protocolLogoAddress(name: string | null | undefined): string | null {
  if (!name) return null;
  return PROTOCOL_TOKENS.find(([re]) => re.test(name))?.[1] ?? null;
}
