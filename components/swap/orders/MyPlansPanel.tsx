"use client";

import { useState, useEffect } from "react";
import { formatUnits } from "viem";
import {
  Calendar,
  Clock,
  CheckCircle2,
  XCircle,
  Trash2,
  PauseCircle,
} from "lucide-react";
import type { OnChainPlan } from "@/src/lib/limitOrders/types";
import { PRICE_DECIMALS } from "@/src/lib/limitOrders/orderMath";
import type { MarketState } from "@/src/lib/limitOrders/useLimitOrders";
import type { PlanRulesContext } from "./PlanRulesEditor";
import PlanSchedule from "./PlanSchedule";
import EarnWithThis from "@/components/stocks/EarnWithThis";
import { PlanProgressLine, PlansSummaryCard, usePlanHistory } from "./PlanProgress";
import { planProgress, summarize, type PlanState } from "@/limit-orders/shared/planHistory";
import { priceText } from "@/src/lib/limitOrders/priceBasis";

interface MyPlansPanelProps {
  plans: OnChainPlan[];
  markets: Record<string, MarketState>;
  quoteSymbol: string;
  quoteDecimals: number;
  onCancelPlan: (id: bigint) => Promise<boolean>;
  isSubmitting: boolean;
  /** When given, each running plan gets a Rules editor (days, time of day, dip and skip filters). */
  rulesCtx?: PlanRulesContext | null;
}

export default function MyPlansPanel({
  plans,
  markets,
  quoteSymbol,
  quoteDecimals,
  onCancelPlan,
  isSubmitting,
  rulesCtx = null,
}: MyPlansPanelProps) {
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTimeSec(Math.floor(Date.now() / 1000));
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const getMarket = (stockToken: string): MarketState | undefined => {
    return markets[stockToken.toLowerCase()];
  };

  // Past runs, read once per change in the plans themselves.
  const version = plans.map((p) => `${p.id}:${p.status}:${p.remaining}`).join(",");
  const history = usePlanHistory(rulesCtx?.chainId ?? null, rulesCtx?.owner ?? null, version);
  const rows = plans.map((p) => {
    const m = getMarket(p.stockToken);
    const decimals = { stock: m?.decimals ?? 8, quote: quoteDecimals };
    const plan: PlanState = { id: p.id.toString(), status: p.status, remaining: p.remaining, isSell: p.isSell, amountPerRun: p.amountPerBuy };
    const priceNow = m?.currentPrice ? Number(formatUnits(m.currentPrice, PRICE_DECIMALS)) : null;
    return { plan, progress: planProgress(plan, history.fills, decimals), priceNow, decimals };
  });
  const progressById = new Map(rows.map((r) => [r.plan.id, r]));
  // Stocks this wallet's recurring buys have actually delivered.
  const boughtSymbols = [
    ...new Set(
      plans.flatMap((p) => {
        const symbol = getMarket(p.stockToken)?.symbol;
        return !p.isSell && symbol && (progressById.get(p.id.toString())?.progress.runsDone ?? 0) > 0 ? [symbol] : [];
      })
    ),
  ];

  const formatInterval = (sec: number) => {
    // Timed plans use an interval up to 2 hours short of whole days, so the chosen time sets each run.
    const days = Math.ceil(sec / 86400);
    if (days >= 1 && days * 86400 - sec <= 7200) sec = days * 86400;
    if (sec === 3600) return "1 hour";
    if (sec === 86400) return "1 day";
    if (sec === 604800) return "1 week";
    if (sec % 86400 === 0) return `${sec / 86400} days`;
    if (sec % 3600 === 0) return `${sec / 3600} hours`;
    return `${sec}s`;
  };

  const handleCancel = async (id: bigint) => {
    setCancellingId(id.toString());
    try {
      await onCancelPlan(id);
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <div className="space-y-3 pt-4">
      <div className="flex items-center justify-between px-1">
        <h4 className="text-sm font-bold text-[var(--ink)]">My Recurring Plans</h4>
        <span className="text-xs text-[var(--ink-muted)]">
          {plans.length} {plans.length === 1 ? "plan" : "plans"}
        </span>
      </div>

      {plans.length > 0 && <PlansSummaryCard summary={summarize(rows)} history={history} />}
      <EarnWithThis symbols={boughtSymbols} />

      <div className="space-y-2.5">
        {plans.length === 0 ? (
          <div className="p-6 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] text-center space-y-1">
            <p className="text-xs text-[var(--ink-muted)] font-medium">
              No recurring plans yet. Set up a schedule above to buy or sell automatically.
            </p>
          </div>
        ) : (
          plans.map((p) => {
            const market = getMarket(p.stockToken);
            const symbol = market?.symbol || "Stock";
            const currentPrice = market?.currentPrice || null;

            // Buy plans escrow quote token; sell plans escrow the stock token.
            const unitDecimals = p.isSell ? (market?.decimals ?? 8) : quoteDecimals;
            const unitSymbol = p.isSell ? symbol : quoteSymbol;
            const amountPerBuyStr = formatUnits(p.amountPerBuy, unitDecimals);
            const remainingRefund = p.amountPerBuy * BigInt(p.remaining);
            const refundStr = formatUnits(remainingRefund, unitDecimals);
            const hasCeiling = p.maxPrice > 0n;
            const ceilingStr = hasCeiling ? priceText(p.maxPrice) : "None";

            const isOpen = p.status === 1;
            const isExecuted = p.status === 2;
            const isCancelled = p.status === 3;

            const isPausedByCeiling =
              isOpen &&
              hasCeiling &&
              currentPrice !== null &&
              (p.isSell ? currentPrice < p.maxPrice : currentPrice > p.maxPrice);

            const isBusy = cancellingId === p.id.toString() || isSubmitting;

            return (
              <div
                key={`plan-${p.id.toString()}`}
                className="p-3.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] shadow-xs space-y-2.5 transition hover:border-[var(--brand)]/30"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
                      <Calendar size={12} /> {p.isSell ? "Recurring sell" : "Recurring buy"}
                    </span>
                    <span className="text-xs font-semibold text-[var(--ink)]">{symbol}</span>
                    <span className="text-[11px] text-[var(--ink-muted)] font-mono">
                      #{p.id.toString()}
                    </span>
                  </div>

                  <div>
                    {isExecuted && (
                      <span className="flex items-center gap-1 text-[11px] text-emerald-500 font-semibold bg-emerald-500/10 px-2 py-0.5 rounded-full">
                        <CheckCircle2 size={12} /> Completed
                      </span>
                    )}
                    {isCancelled && (
                      <span className="flex items-center gap-1 text-[11px] text-zinc-400 font-semibold bg-zinc-500/10 px-2 py-0.5 rounded-full">
                        <XCircle size={12} /> Cancelled
                      </span>
                    )}
                    {isOpen && isPausedByCeiling && (
                      <span className="flex items-center gap-1 text-[11px] text-amber-500 font-semibold bg-amber-500/10 px-2 py-0.5 rounded-full">
                        <PauseCircle size={12} /> {p.isSell ? "Waiting for a higher price" : "Waiting for a lower price"}
                      </span>
                    )}
                    {isOpen && !isPausedByCeiling && (
                      <span className="text-[11px] text-blue-500 font-semibold bg-blue-500/10 px-2 py-0.5 rounded-full">
                        Active ({p.remaining} left)
                      </span>
                    )}
                  </div>
                </div>

                {/* Plan details */}
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="p-2 rounded-xl bg-[var(--surface-2)]">
                    <span className="block text-[11px] text-[var(--ink-muted)] uppercase tracking-wider">
                      {p.isSell ? "Per sale" : "Per buy"}
                    </span>
                    <span className="font-semibold text-[var(--ink)] tabular-nums">
                      {amountPerBuyStr} {unitSymbol}
                    </span>
                  </div>

                  <div className="p-2 rounded-xl bg-[var(--surface-2)]">
                    <span className="block text-[11px] text-[var(--ink-muted)] uppercase tracking-wider">
                      Frequency
                    </span>
                    <span className="font-semibold text-[var(--ink)] tabular-nums">
                      {formatInterval(p.interval)}
                    </span>
                  </div>

                  <div className="p-2 rounded-xl bg-[var(--surface-2)]">
                    <span className="block text-[11px] text-[var(--ink-muted)] uppercase tracking-wider">
                      {p.isSell ? "Sells above" : "Buys up to"}
                    </span>
                    <span className="font-semibold text-[var(--ink)] tabular-nums">
                      {hasCeiling ? `$${ceilingStr}` : "None"}
                    </span>
                  </div>
                </div>

                {history.status === "ready" && progressById.has(p.id.toString()) && (
                  <PlanProgressLine
                    progress={progressById.get(p.id.toString())!.progress}
                    isSell={p.isSell}
                    stockSymbol={symbol}
                    stockDecimals={market?.decimals ?? 8}
                    quoteDecimals={quoteDecimals}
                    priceNow={progressById.get(p.id.toString())!.priceNow}
                  />
                )}

                {isOpen && (
                  <PlanSchedule
                    planId={p.id.toString()}
                    stockToken={p.stockToken}
                    nextTime={p.nextTime}
                    remaining={p.remaining}
                    isSell={p.isSell}
                    nowSec={currentTimeSec}
                    ctx={rulesCtx ?? undefined}
                  />
                )}

                {/* Action: Cancel plan */}
                {isOpen && (
                  <div className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)]">
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      Refund if cancelled:{" "}
                      <span className="font-semibold text-[var(--ink)]">
                        {refundStr} {unitSymbol}
                      </span>
                    </span>

                    <button
                      type="button"
                      onClick={() => handleCancel(p.id)}
                      disabled={isBusy}
                      className="flex items-center gap-1 text-[11px] font-semibold text-rose-500 px-2.5 py-1.5 rounded-lg hover:bg-rose-500/10 transition disabled:opacity-50"
                    >
                      <Trash2 size={12} /> Cancel Plan
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
