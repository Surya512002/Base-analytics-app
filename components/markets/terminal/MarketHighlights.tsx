"use client";

import { Flame, Rocket, TrendingDown, TrendingUp, type LucideIcon } from "lucide-react";
import { highlights, type MarketItem } from "@/lib/markets/board";
import { Logo, Pick, compactUsd, priceText } from "./MarketBits";
import { CELLS } from "@/components/profile/ProfileBox";

/** Four things worth a look right now, each opening in the Markets terminal. */
export default function MarketHighlights({ items, loading, onPick }: { items: MarketItem[]; loading: boolean; onPick?: (address: string) => void }) {
  const top = highlights(items);
  const cards: Array<{ title: string; icon: LucideIcon; item: MarketItem | undefined; note: (x: MarketItem) => string }> = [
    { title: "Top stock", icon: TrendingUp, item: top.gainer, note: (x) => (x.change24h === null ? "" : `+${x.change24h.toFixed(2)}% today`) },
    { title: "Most traded stock", icon: Flame, item: top.traded, note: (x) => `${compactUsd(x.volume24h)} in 24h` },
    { title: "Biggest stock fall", icon: TrendingDown, item: top.faller, note: (x) => (x.change24h === null ? "" : `${x.change24h.toFixed(2)}% today`) },
    { title: "Newest launch", icon: Rocket, item: top.launch, note: () => "Launched here" },
  ];

  // Columns follow the box's own width: it also sits in Home's narrow middle column.
  return (
    <div className="@container">
      <ul className={`${CELLS} grid-cols-1 @xs:grid-cols-2 @3xl:grid-cols-4`}>
        {cards.map(({ title, icon: Icon, item, note }) => {
          const muted = "text-[var(--ink-muted)]";
          const body = (
            <>
              <span className={`flex items-center gap-1.5 text-[13px] font-bold ${muted}`}>
                <Icon size={16} aria-hidden /> {title}
              </span>
              {item ? (
                <>
                  <span className="flex min-w-0 items-center gap-2">
                    <Logo item={item} size={36} />
                    <span className="truncate text-lg font-black">{item.symbol}</span>
                  </span>
                  <span className="whitespace-nowrap text-xl font-black tabular-nums @md:text-2xl">{priceText(item.priceUsd)}</span>
                  <span className={`text-[13px] font-bold ${muted}`}>{note(item)}</span>
                </>
              ) : (
                <span className={`py-6 text-[13px] ${muted}`}>{loading ? "Loading…" : "Nothing to show yet."}</span>
              )}
            </>
          );
          const box = "flex h-full min-h-[148px] w-full min-w-0 flex-col gap-2 bg-[var(--surface)] p-4 text-[var(--ink)]";
          return (
            <li key={title} className="flex min-w-0">
              {item ? (
                <Pick address={item.address} onPick={onPick} className={`${box} transition-colors hover:bg-[var(--surface-2)]`}>
                  {body}
                </Pick>
              ) : (
                <div role="status" className={box}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
