"use client";

import Link from "next/link";
import { AUTO_INVEST_HREF, LIMIT_ORDERS_HREF, MY_ORDERS_HREF, MY_STOCKS_HREF, STOCK_LIST_HREF } from "@/lib/constants/destinations";
import { isLimitOrdersFeatureEnabled } from "@/src/lib/limitOrders/featureFlag";

type Item = { id: string; label: string; href: string; badge?: number };

/** The switches at the top of a place. Each one is a real link, so back and sharing work. */
export default function PlaceTabs({
  label,
  items,
  current,
  onSelect,
}: {
  label: string;
  items: Item[];
  current: string;
  /** For a switch whose page is already open: the address may not change, so set the view too. */
  onSelect?: (id: string) => void;
}) {
  return (
    <nav aria-label={label} className="place-tabs">
      {items.map((item) => (
        <Link
          key={item.id}
          href={item.href}
          scroll={false}
          aria-current={current === item.id ? "page" : undefined}
          onClick={() => onSelect?.(item.id)}
        >
          {item.label}
          {Boolean(item.badge) && <span className="place-tabs-badge">{item.badge}</span>}
        </Link>
      ))}
    </nav>
  );
}

export type TradeView = "orders" | "auto-invest" | "chart";

/** The trading switches, which now sit in Markets beside Stocks and All tokens. */
export function tradeItems(openOrders?: number, plans?: number): Item[] {
  return [
    { id: "chart", label: "Chart", href: "/trade" },
    ...(isLimitOrdersFeatureEnabled()
      ? [
          { id: "orders", label: "Limit and stop", href: LIMIT_ORDERS_HREF, badge: openOrders },
          { id: "auto-invest", label: "Auto-invest", href: AUTO_INVEST_HREF, badge: plans },
        ]
      : []),
  ];
}

/** Markets and trading are one place: the same switches show on the stock list, the chart, orders and auto-invest. */
export function TradeTabs({
  current,
  openOrders,
  plans,
  onSelect,
}: {
  current: TradeView;
  openOrders?: number;
  plans?: number;
  onSelect?: (id: TradeView) => void;
}) {
  return (
    <div className="mx-auto w-full max-w-[640px]">
      <PlaceTabs
        label="Markets"
        current={current}
        onSelect={(id) => (id === "chart" || id === "orders" || id === "auto-invest") && onSelect?.(id)}
        items={[{ id: "stocks", label: "Stocks", href: STOCK_LIST_HREF }, { id: "all", label: "All tokens", href: "/explore" }, ...tradeItems(openOrders, plans)]}
      />
    </div>
  );
}

export function AccountTabs({ current, creatorHref = "/profile" }: { current: "holdings" | "orders" | "creator"; creatorHref?: string }) {
  return (
    <div className="mx-auto w-full max-w-[480px]">
      <PlaceTabs
        label="Profile"
        current={current}
        items={[
          { id: "holdings", label: "Holdings", href: MY_STOCKS_HREF },
          ...(isLimitOrdersFeatureEnabled() ? [{ id: "orders", label: "Orders", href: MY_ORDERS_HREF }] : []),
          { id: "creator", label: "Creator", href: creatorHref },
        ]}
      />
    </div>
  );
}
