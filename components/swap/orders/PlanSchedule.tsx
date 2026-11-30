"use client";

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { PLAN_RULES_ENABLED } from "@/lib/plans/hold-client";
import { localWhen, nextBuyAt } from "@/src/lib/limitOrders/buyTiming";
import { stockMarketWait } from "@/limit-orders/shared/marketCalendar";
import { describeRules, type PlanRules } from "@/limit-orders/shared/planRules";
import PlanRulesEditor, { type PlanRulesContext } from "./PlanRulesEditor";

/** When an open plan runs next, why it is waiting, and its rules. */
export default function PlanSchedule({
  planId,
  stockToken,
  nextTime,
  remaining,
  isSell,
  nowSec,
  ctx,
}: {
  planId: string;
  stockToken: string;
  nextTime: number;
  remaining: number;
  isSell: boolean;
  nowSec: number;
  ctx?: PlanRulesContext;
}) {
  const [rules, setRules] = useState<PlanRules | null>(null);
  const chainId = ctx?.chainId ?? 8453;

  useEffect(() => {
    if (!PLAN_RULES_ENABLED) return;
    let alive = true;
    fetch(`/api/plans/rules?chainId=${chainId}&planId=${planId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { rules?: PlanRules | null } | null) => {
        if (alive && j) setRules(j.rules ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [chainId, planId]);

  const from = new Date(Math.max(nowSec, nextTime) * 1000);
  const at = nextBuyAt(from, chainId, stockToken, rules);
  const closed = nextTime <= nowSec ? stockMarketWait(chainId, stockToken, from) : null;
  const dueNow = at !== null && at.getTime() <= nowSec * 1000;
  const priceRule = Boolean(rules?.dip || rules?.skipIfUp);
  const word = isSell ? "sale" : "buy";

  return (
    <>
      <div className="space-y-0.5 rounded-xl bg-[var(--surface-2)] px-2.5 py-1.5 text-[11px] text-[var(--ink-muted)]">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1">
            <Clock size={12} aria-hidden />
            {at === null ? `Next ${word}: no date yet` : dueNow ? `Next ${word}: due now` : `Next ${word}: about ${localWhen(at)} (your time)`}
          </span>
          <span className="shrink-0">Runs left: {remaining}</span>
        </div>
        {closed && <p>Waiting: {closed}.</p>}
        {rules && <p>Your rules: {describeRules(rules)}.{priceRule ? " The price rule can delay it further." : ""}</p>}
        {dueNow && <p>If it stays due for more than a few minutes in market hours, the price or pool check is holding it. You can cancel any time.</p>}
      </div>
      {ctx && PLAN_RULES_ENABLED && <PlanRulesEditor planId={planId} ctx={ctx} onSaved={setRules} />}
    </>
  );
}
