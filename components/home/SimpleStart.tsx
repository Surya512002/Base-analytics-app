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
import SafetyNote from "@/components/ui/SafetyNote";
import HomeTerminal from "@/components/home/HomeTerminal";
import type { WalletAppState } from "@/hooks/useWalletApp";
import ProfileBox, { CELL, CELLS, PILL } from "@/components/profile/ProfileBox";
import { ENTRIES, GROUPS } from "@/lib/nav/directory";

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

/** Home: the three-column ledger terminal, then every place to start, extras folded at the bottom. */
export default function SimpleStart({ app, guest, onRequestConnect }: { app: WalletAppState; guest?: boolean; onRequestConnect?: () => void }) {

  return (
    <div className="mx-auto w-full space-y-5 pb-8">
      <HomeTerminal app={app} guest={guest} onRequestConnect={onRequestConnect} />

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
