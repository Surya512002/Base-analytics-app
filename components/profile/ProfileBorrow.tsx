"use client";

import Link from "next/link";
import { formatUnits } from "viem";
import { HandCoins } from "lucide-react";
import { useCompliance } from "@/hooks/useCompliance";
import { useIndexBorrow } from "@/hooks/useIndexBorrow";
import { BORROW_HREF } from "@/lib/constants/destinations";
import { previewBorrow } from "@/lib/lending/aave-v4/index-borrow";
import { coveringRiskPremium, withRiskPremium } from "@/lib/lending/aave-v4/math";
import ProfileBox, { CELL, CELLS, PILL_MAIN } from "./ProfileBox";
import { usd } from "./ProfileStocks";

/**
 * What the owner could borrow from Aave against the stocks they hold, live, with one button to the full
 * borrow form (which shows the risk before anything is signed).
 */
export default function ProfileBorrow({ wallet }: { wallet: string }) {
  const compliance = useCompliance();
  const { overview, account, failed } = useIndexBorrow(wallet);
  if (!compliance.status.features["stocks.lend"] || (compliance.isRestricted && !compliance.canEnter)) return null;

  const ready = overview && account;
  // Everything held or already locked, as if all of it were locked: the most the form can offer.
  const lines = ready
    ? account.stocks.map((s) => {
        const raw = s.lockedRaw + (!s.paused && !s.frozen ? s.walletRaw : BigInt(0));
        return { usd: Number(formatUnits(raw, s.decimals)) * s.priceUsd, collateralFactor: s.collateralFactor, riskPremium: s.riskPremium, on: raw > BigInt(0) };
      })
    : [];
  if (ready && !lines.some((l) => l.on)) return null;
  const debt = ready ? Number(formatUnits(account.debtRaw, 6)) : 0;
  const limits = ready ? previewBorrow(lines, debt, 0, overview.usdc.availableUsd) : null;
  const apr = ready ? withRiskPremium(overview.usdc.borrowApr, coveringRiskPremium(lines, limits!.carefulUsd + debt)) : null;
  const dash = (v: string | null) => (v == null ? "—" : v);
  const cells: Array<[string, string, string]> = [
    ["Careful", dash(limits && usd(limits.carefulUsd)), "Prices can fall 50% before any are sold"],
    ["Most", dash(limits && usd(limits.maxUsd)), "At the safety limit"],
    ["Interest", dash(apr == null ? null : `${apr.toFixed(2)}% a year`), "Changes with the market"],
    ["You owe", dash(ready ? usd(debt) : null), debt > 0 ? "Repay any time from the form" : "Nothing borrowed yet"],
  ];
  const note = failed ? "— Couldn't read the lending market just now." : !ready ? "Reading the lending market…" : `Borrow USDC from Aave. Your stocks stay yours and come back when you repay.`;
  return (
    <ProfileBox
      title="Borrow against your stocks"
      note={note}
      actions={
        <Link href={BORROW_HREF} className={PILL_MAIN}>
          <HandCoins size={14} aria-hidden /> {debt > 0 ? "Borrow or repay" : "Borrow USDC"}
        </Link>
      }
    >
      <ul className={`${CELLS} grid-cols-2 lg:grid-cols-4`}>
        {cells.map(([label, value, hint]) => (
          <li key={label} className={CELL}>
            <span className="text-xs font-bold text-[var(--ink-muted)]">{label}</span>
            <span className="text-base font-black tabular-nums text-[var(--ink)]">{value}</span>
            <span className="text-xs text-[var(--ink-muted)]">{hint}</span>
          </li>
        ))}
      </ul>
    </ProfileBox>
  );
}
