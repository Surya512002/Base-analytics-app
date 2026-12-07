import { encodeAbiParameters, parseAbiParameters, keccak256 } from "viem";
import type { MorphoMarketParams } from "./types";

/** Compute canonical Morpho Blue market ID (keccak256 of abi-encoded market params) */
export function getMorphoMarketId(params: MorphoMarketParams): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      parseAbiParameters("address, address, address, address, uint256"),
      [
        params.loanToken,
        params.collateralToken,
        params.oracle,
        params.irm,
        params.lltv,
      ]
    )
  );
}

const MORPHO_VIRTUAL_SHARES = BigInt(1_000_000); // Morpho adds virtual shares and one virtual asset to every market

/**
 * Debt in loan-token units for a borrower's shares, rounded up like Morpho does. Borrow shares are NOT
 * loan-token units: a market carries a 1,000,000x virtual offset, so reading shares as USDC is off by a million.
 */
export function morphoDebtAssets(borrowShares: bigint, totalBorrowAssets: bigint, totalBorrowShares: bigint): bigint {
  const num = borrowShares * (totalBorrowAssets + BigInt(1));
  const den = totalBorrowShares + MORPHO_VIRTUAL_SHARES;
  return (num + den - BigInt(1)) / den;
}
