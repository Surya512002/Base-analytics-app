"use client";

import Link from "next/link";
import {
  ArrowLeftRight,
  CalendarClock,
  CandlestickChart,
  ChevronDown,
  CircleDollarSign,
  Coins,
  Compass,
  FileText,
  Gift,
  Globe,
  Landmark,
  Layers,
  LifeBuoy,
  Lock,
  PackageOpen,
  PieChart,
  ReceiptText,
  Rocket,
  Scale,
  ScrollText,
  Sparkles,
  Target,
  TriangleAlert,
  type LucideIcon,
  ArrowDownToLine,
  HandCoins,
  WandSparkles,
} from "lucide-react";
import TokenLogo from "@/components/ui/TokenLogo";
import SafetyNote from "@/components/ui/SafetyNote";
import ProfileBox, { CELL, CELLS, PILL, PILL_MAIN } from "@/components/profile/ProfileBox";
import { useStockMarkets } from "@/hooks/useMarketsData";
import MarketHighlights from "@/components/markets/terminal/MarketHighlights";
import StockHeatmap from "@/components/markets/terminal/StockHeatmap";
import { useMarketBoard } from "@/hooks/useMarketBoard";
import { STOCK_LIST_HREF } from "@/lib/constants/destinations";
import { mostTraded } from "@/lib/markets/most-traded";
import { ENTRIES, GROUPS, PLACE_HREF } from "@/lib/nav/directory";

/** Names, notes and addresses come from the directory, so a thing is called the same everywhere. */
const entry = (id: string) => ENTRIES.find((e) => e.id === id)!;

const ICONS: Record<string, LucideIcon> = {
  swap: ArrowLeftRight,
  "sell-many": ArrowDownToLine,
  "smart-deposit": WandSparkles,
  borrow: HandCoins,
  orders: Target,
  "auto-invest": CalendarClock,
  index: Layers,
  chart: CandlestickChart,
  tokens: Compass,
  lend: Landmark,
  vaults: Coins,
  compare: Scale,
  "send-gift": Gift,
  "receive-gift": PackageOpen,
  drops: Sparkles,
  holdings: PieChart,
  "my-orders": ReceiptText,
  creator: CircleDollarSign,
  launch: Rocket,
  help: LifeBuoy,
  docs: FileText,
  risks: TriangleAlert,
  terms: ScrollText,
  privacy: Lock,
  regions: Globe,
};

/** Every place to start, two even rows of six on a computer. */
/** Newer one-step tools, tagged so people notice them. */
const NEW = new Set(["sell-many", "smart-deposit", "borrow"]);
const START = ["swap", "sell-many", "smart-deposit", "borrow", "orders", "auto-invest", "index", "chart", "tokens", "lend", "vaults", "compare", "send-gift", "receive-gift", "launch"];
const YOURS = ["holdings", "my-orders", "creator", "drops"];

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One folded row of the More box, the same as on the profile. */
function Fold({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <details className="group py-1">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold text-[var(--ink)]">
        <span className="min-w-0">
          {title}
          {note && <span className="block text-xs font-normal text-[var(--ink-muted)]">{note}</span>}
        </span>
        <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--ink-muted)] transition group-open:rotate-180" />
      </summary>
      <div className="pb-4 pt-2">{children}</div>
    </details>
  );
}

/** Home, laid out like the profile: one navy box, the heat map, then plain boxes, extras folded at the bottom. */
export default function SimpleStart() {
  const { stocks, loading } = useStockMarkets();
  const popular = mostTraded(stocks, 6);
  const board = useMarketBoard();

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 pb-8">
      <section aria-labelledby="home-title" className="pulse-surface pulse-solid w-full min-w-0 p-4 sm:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 id="home-title" className="text-2xl font-black leading-tight sm:text-3xl">Tokenized US stocks on Base</h1>
            <p className="pt-1 text-sm text-[var(--ink-soft)]">Buy with USDC or ETH. They stay in your own wallet.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={PLACE_HREF.swap} className={PILL}>Swap</Link>
            <Link href={PLACE_HREF.earn} className={PILL}>Earn</Link>
            <Link href={STOCK_LIST_HREF} className={PILL_MAIN}>Buy a stock</Link>
          </div>
        </div>

        <div className="mt-5 border-t border-[var(--border-subtle)] pt-5">
          <div className="flex items-center justify-between gap-3 pb-3">
            <h2 className="text-sm font-bold">Popular today</h2>
            <Link href={STOCK_LIST_HREF} className="flex min-h-11 items-center text-xs font-bold underline-offset-4 hover:underline">
              See all stocks
            </Link>
          </div>
          {popular.length === 0 ? (
            <p role="status" className="text-xs text-[var(--ink-soft)]">{loading ? "Loading prices…" : "Prices are not available right now."}</p>
          ) : (
            <ul className="flex snap-x gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {popular.map((s) => (
                <li key={s.address} className="shrink-0 snap-start">
                  <Link href={`/trade?token=${s.address}`} className="flex min-h-12 items-center gap-2 rounded-full border border-[var(--border-subtle)] py-1.5 pl-1.5 pr-4 hover:bg-white/10">
                    <TokenLogo address={s.address} symbol={s.symbol} size={32} />
                    <span className="whitespace-nowrap text-xs tabular-nums">
                      <span className="block font-bold">{s.symbol}</span>
                      <span className="block text-[var(--ink-soft)]">
                        {usd(s.price)}
                        {/* The feed sends 0 when it has no change figure, so 0 is not shown. */}
                        {s.change24h !== 0 && (
                          <span className="ml-1 font-bold">
                            {s.change24h > 0 ? "+" : ""}
                            {s.change24h.toFixed(2)}%
                          </span>
                        )}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <StockHeatmap items={board.items} loading={board.loading} />

      <ProfileBox title="Market highlights" note="Live from Base" actions={<Link href="/explore" className={PILL}>Open Markets</Link>}>
        <MarketHighlights items={board.items} loading={board.loading} />
      </ProfileBox>

      <ProfileBox title="Start here" note="Everything you can do in the app">
        <nav aria-label="Start here">
          <ul className={`${CELLS} grid-cols-2 sm:grid-cols-3 lg:grid-cols-5`}>
            {START.map((id, i) => {
              const e = entry(id);
              const Icon = ICONS[id]!;
              return (
                <li key={id} className={`flex ${START.length % 2 && i === START.length - 1 ? "col-span-2 sm:col-span-1" : ""}`}>
                  <Link href={e.href} className={`${CELL} w-full transition-colors hover:bg-[var(--surface-2)]`}>
                    <Icon size={18} aria-hidden className="text-[var(--brand-text)]" />
                    <span className="flex items-center gap-1.5 pt-1 text-sm font-bold text-[var(--ink)]">
                      {e.title}
                      {NEW.has(id) && <span className="rounded-full bg-[var(--brand)] px-1.5 py-0.5 text-[9px] font-black uppercase text-white">New</span>}
                    </span>
                    <span className="text-xs text-[var(--ink-muted)]">{e.note}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </ProfileBox>

      <ProfileBox title="More">
        <div className="divide-y divide-[var(--border-subtle)]">
          <Fold title="Your space" note="Holdings, orders, creator earnings and drops">
            <ul className="flex flex-wrap gap-2">
              {YOURS.map((id) => {
                const e = entry(id);
                const Icon = ICONS[id]!;
                return (
                  <li key={id}>
                    <Link href={e.href} className={PILL}>
                      <Icon size={14} aria-hidden /> {e.title}
                      {e.soon && <span className="font-normal text-[var(--ink-muted)]">(soon)</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </Fold>
          <Fold title="How your wallet stays yours" note="You approve every transaction in your own wallet">
            <SafetyNote className="max-w-[70ch]" />
          </Fold>
          {GROUPS.filter((g) => g.id === "help").map((group) => (
            <Fold key={group.id} title="Help and legal" note="Help, documents, risks, terms and privacy">
              <ul className="flex flex-wrap gap-2">
                {group.entries.map((e) => {
                  const Icon = ICONS[e.id] ?? FileText;
                  return (
                    <li key={e.id}>
                      <Link href={e.href} className={PILL}>
                        <Icon size={14} aria-hidden /> {e.title}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Fold>
          ))}
        </div>
      </ProfileBox>
    </div>
  );
}
