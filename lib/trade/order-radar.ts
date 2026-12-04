/** Why an open order has or has not filled, from the same Chainlink price the contract reads. No I/O. */
import { distancePct, oracleHealth } from "@/lib/trade/safety";
import type { OrderKind } from "@/src/lib/limitOrders/orderMath";

/** Gap at which the closeness bar is empty. Only sets the bar's scale. */
const BAR_RANGE_PCT = 10;

export type OrderRadar = {
  state: "unknown" | "paused" | "stale" | "ready" | "waiting";
  /** 0 to 100, or null when there is no price to measure from. */
  closeness: number | null;
  reason: string;
};

export function orderRadar(a: {
  kind: OrderKind;
  /** USD. For a trailing stop, its current stop. */
  trigger: number;
  price: number | null;
  updatedAt: number;
  maxStalenessSeconds: number;
  marketEnabled: boolean;
  nowSec: number;
}): OrderRadar {
  const gap = a.price == null ? null : distancePct(a.price, a.trigger);
  if (gap == null || !(a.trigger > 0)) return { state: "unknown", closeness: null, reason: "Price not read yet." };

  const rises = a.kind === "LIMIT_SELL";
  const reached = rises ? gap <= 0 : gap >= 0;
  const closeness = reached ? 100 : Math.max(0, Math.round(100 * (1 - Math.abs(gap) / BAR_RANGE_PCT)));

  if (!a.marketEnabled) return { state: "paused", closeness, reason: "This market is paused, so the order waits." };
  const feed = oracleHealth(a.updatedAt, a.maxStalenessSeconds, a.nowSec);
  if (feed.state === "stale" || feed.state === "unknown") return { state: "stale", closeness, reason: `${feed.label}.` };
  if (reached) {
    return {
      state: "ready",
      closeness,
      reason: "Price reached. Waiting for the keeper to fill it. If it stays like this, the keeper is not running or the pool cannot give your minimum. You can cancel any time.",
    };
  }
  return { state: "waiting", closeness, reason: `Waiting: the price needs to ${rises ? "rise" : "fall"} ${Math.abs(gap).toFixed(2)}% more.` };
}
