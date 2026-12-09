import { AlertTriangle } from "lucide-react";
import { HEADLINE_POOL_MIN_TVL_USD } from "@/lib/lending/constants";

const WHY =
  "Small pool: the yearly rate is a few days of fees and rewards shared by very little money, so it looks huge. It can drop fast once more money joins.";

/** A pool under $50K: its rate is real but swings, so it never headlines and always carries this label. */
export const isSmallPoolUsd = (usd: number | null | undefined) => usd != null && usd > 0 && usd < HEADLINE_POOL_MIN_TVL_USD;

export function SmallPoolBadge() {
  return (
    <span title={WHY} className="inline-flex items-center gap-0.5 whitespace-nowrap font-sans text-[11px] font-bold text-amber-700 dark:text-amber-300">
      <AlertTriangle size={10} aria-hidden /> Small pool
    </span>
  );
}

/** One explanation per list, shown only when the list has a small pool in it. */
export function SmallPoolNote() {
  return (
    <details className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-[var(--ink)]">
      <summary className="flex min-h-6 cursor-pointer items-center gap-1.5 font-bold">
        <AlertTriangle size={12} className="text-amber-600 dark:text-amber-400" aria-hidden />
        Why do &quot;Small pool&quot; rates look so high?
      </summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--ink-soft)]">
        <li>
          The rate is real, but it is a few days of fees and rewards stretched over a year and shared by very little money (under $
          {HEADLINE_POOL_MIN_TVL_USD / 1000}K). A few dollars of rewards can show up as hundreds or thousands of percent.
        </li>
        <li>It drops quickly when more money joins the pool or trading slows. You are unlikely to earn it for a whole year.</li>
        <li>Small pools move a lot on each trade: entering or leaving can cost more, and if the stock&apos;s price moves you can get back less than you put in.</li>
        <li>Rates are never promised. Start small, and check the pool&apos;s size before you deposit.</li>
      </ul>
    </details>
  );
}
