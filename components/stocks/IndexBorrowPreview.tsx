"use client";

import Link from "next/link";
import { HandCoins } from "lucide-react";
import { useAaveV4 } from "@/components/lending/useAaveV4";
import { useCompliance } from "@/hooks/useCompliance";
import { MY_STOCKS_HREF } from "@/lib/constants/destinations";
import { previewBorrow } from "@/lib/lending/aave-v4/index-borrow";
import { coveringRiskPremium, withRiskPremium } from "@/lib/lending/aave-v4/math";

/** In the builder, before anything is bought: what this index could later borrow, from live Aave figures. */
export default function IndexBorrowPreview({ weights, totalUsd }: { weights: Record<string, number>; totalUsd: number }) {
  const compliance = useCompliance();
  const { overview } = useAaveV4(true);
  const restricted = !compliance.status.features["stocks.lend"] || (compliance.isRestricted && !compliance.canEnter);
  if (restricted || !overview?.usdc.borrowable || !(totalUsd > 0)) return null;

  const symbols = Object.keys(weights).filter((s) => weights[s]! > 0);
  const usable = overview.stocks.filter((s) => symbols.includes(s.symbol) && !s.paused && !s.frozen);
  const lines = usable.map((s) => ({ usd: (totalUsd * weights[s.symbol]!) / 100, collateralFactor: s.collateralFactor, riskPremium: s.riskPremium, on: true }));
  const { carefulUsd } = previewBorrow(lines, 0, 0, overview.usdc.availableUsd);
  if (carefulUsd < 1) return null;
  const apr = withRiskPremium(overview.usdc.borrowApr, coveringRiskPremium(lines, carefulUsd));

  return (
    <p className="flex items-start gap-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-3 text-[13px] text-[var(--ink)]">
      <HandCoins size={15} aria-hidden className="mt-0.5 shrink-0 text-[var(--brand-text)]" />
      <span>
        <b>
          Once bought, you could borrow about ${carefulUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })} against it
        </b>{" "}
        at a careful level ({usable.length} of {symbols.length} stocks qualify, interest about {apr.toFixed(2)}% a year, rates change). Stocks can be sold if prices fall.{" "}
        <Link href={MY_STOCKS_HREF} className="font-bold text-[var(--brand-text)] underline">
          Borrow from Holdings
        </Link>
      </span>
    </p>
  );
}
