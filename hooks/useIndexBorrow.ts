"use client";

import { useCallback, useEffect, useState } from "react";
import { erc20Abi, type Address } from "viem";
import { useAaveV4 } from "@/components/lending/useAaveV4";
import { AAVE_V4_RESERVES, AAVE_V4_SPOKE, AAVE_V4_SPOKE_ABI, AAVE_V4_USDC_RESERVE_ID } from "@/lib/lending/aave-v4/constants";
import type { AaveV4Overview, AaveV4StockMarket } from "@/lib/lending/aave-v4/read";
import { createBatchedBaseReadClient } from "@/lib/utils/base-rpc";

const USDC = AAVE_V4_RESERVES.USDC.address as Address;

export type BorrowStock = AaveV4StockMarket & {
  /** Tokens in the wallet, and what is already locked in the market. */
  walletRaw: bigint;
  lockedRaw: bigint;
  allowanceRaw: bigint;
  collateralOn: boolean;
};

export type BorrowAccount = { stocks: BorrowStock[]; debtRaw: bigint; usdcRaw: bigint; usdcAllowanceRaw: bigint };

/** Everything one wallet needs for borrowing, read together in raw units. */
export async function readBorrowAccount(user: Address, overview: AaveV4Overview): Promise<BorrowAccount> {
  const client = createBatchedBaseReadClient();
  const spoke = { address: AAVE_V4_SPOKE, abi: AAVE_V4_SPOKE_ABI } as const;
  const [stocks, debtRaw, usdcRaw, usdcAllowanceRaw] = await Promise.all([
    Promise.all(
      overview.stocks.map(async (s) => {
        const [walletRaw, allowanceRaw, lockedRaw, status] = await Promise.all([
          client.readContract({ address: s.address, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
          client.readContract({ address: s.address, abi: erc20Abi, functionName: "allowance", args: [user, AAVE_V4_SPOKE] }),
          client.readContract({ ...spoke, functionName: "getUserSuppliedAssets", args: [s.reserveId, user] }),
          client.readContract({ ...spoke, functionName: "getUserReserveStatus", args: [s.reserveId, user] }),
        ]);
        return { ...s, walletRaw, allowanceRaw, lockedRaw, collateralOn: status[0] };
      })
    ),
    client.readContract({ ...spoke, functionName: "getUserTotalDebt", args: [AAVE_V4_USDC_RESERVE_ID, user] }),
    client.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [user] }),
    client.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [user, AAVE_V4_SPOKE] }),
  ]);
  return { stocks, debtRaw, usdcRaw, usdcAllowanceRaw };
}

/** Live market figures plus the wallet's side of them; `account` is null until read. */
export function useIndexBorrow(user: string | null) {
  const market = useAaveV4(Boolean(user));
  const { overview } = market;
  // Kept with the wallet it was read for, so switching wallets never shows the previous one's stocks.
  const [read, setRead] = useState<{ user: string; account: BorrowAccount } | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    if (!user || !overview) return null;
    try {
      const next = await readBorrowAccount(user as Address, overview);
      setRead({ user, account: next });
      setFailed(false);
      return next;
    } catch {
      setFailed(true);
      return null;
    }
  }, [user, overview]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const account = read && read.user === user ? read.account : null;
  return { overview, account, failed: failed || (!overview && market.failed), refresh };
}
