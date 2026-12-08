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

/** Two big links under the tab strip, which is too narrow on a phone to show every switch by name. */
export function TradeShortcuts() {
  if (!isLimitOrdersFeatureEnabled()) return null;
  const cards = [
    { href: AUTO_INVEST_HREF, title: "Auto-invest", note: "Buy a stock or basket on a schedule" },
    { href: LIMIT_ORDERS_HREF, title: "Limit and stop", note: "Buy the dip or stop a loss" },
  ];
  return (
    <div className="grid w-full grid-cols-1 gap-2 min-[420px]:grid-cols-2">
      {cards.map((c) => (
        <Link
          key={c.href}
          href={c.href}
          className="flex min-h-14 flex-col justify-center rounded-2xl border border-[var(--edge)] bg-[var(--surface)] px-4 py-2 transition-colors hover:border-[var(--brand)]"
        >
          <span className="text-sm font-bold text-[var(--ink)]">{c.title}</span>
          <span className="text-xs text-[var(--ink-muted)]">{c.note}</span>
        </Link>
      ))}
    </div>
  );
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
        // Overview first: it has check-in, stocks with Share, and the invite link; the other two are the detail pages.
        items={[
          { id: "creator", label: "Overview", href: creatorHref },
          { id: "holdings", label: "All holdings", href: MY_STOCKS_HREF },
          ...(isLimitOrdersFeatureEnabled() ? [{ id: "orders", label: "Orders", href: MY_ORDERS_HREF }] : []),
        ]}
      />
    </div>
  );
}
