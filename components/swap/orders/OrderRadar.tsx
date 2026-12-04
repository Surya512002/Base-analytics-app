import { orderRadar } from "@/lib/trade/order-radar";
import { oracleHealth } from "@/lib/trade/safety";
import { PRICE_DECIMALS, type OrderKind } from "@/src/lib/limitOrders/orderMath";
import { priceText } from "@/src/lib/limitOrders/priceBasis";
import type { MarketState } from "@/src/lib/limitOrders/useLimitOrders";

const BAR_COLOR = { ready: "bg-emerald-500", waiting: "bg-[var(--brand)]", stale: "bg-amber-500", paused: "bg-amber-500", unknown: "bg-zinc-400" };

export default function OrderRadar({ kind, trigger, market, nowSec }: { kind: OrderKind; trigger: bigint; market: MarketState | undefined; nowSec: number }) {
  const usd = (v: bigint) => Number(v) / 10 ** PRICE_DECIMALS;
  const price = market?.currentPrice || null;
  const radar = orderRadar({
    kind,
    trigger: usd(trigger),
    price: price ? usd(price) : null,
    updatedAt: market?.updatedAt ?? 0,
    maxStalenessSeconds: market?.maxStalenessSeconds ?? 0,
    marketEnabled: market?.enabled ?? true,
    nowSec,
  });

  return (
    <div className="space-y-1 text-[11px] text-[var(--ink-muted)]">
      <div
        role="progressbar"
        aria-label="How close the price is to your order"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={radar.closeness ?? undefined}
        className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]"
      >
        <div className={`h-full rounded-full transition-all ${BAR_COLOR[radar.state]}`} style={{ width: `${radar.closeness ?? 0}%` }} />
      </div>
      <p className={radar.state === "ready" ? "font-semibold text-[var(--ink)]" : undefined}>{radar.reason}</p>
      <p className="tabular-nums">
        Chainlink {price ? `$${priceText(price)}` : "—"}
        {price && market ? ` · ${oracleHealth(market.updatedAt, market.maxStalenessSeconds, nowSec).label}` : ""}
      </p>
    </div>
  );
}
