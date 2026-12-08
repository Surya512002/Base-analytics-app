import type { Metadata } from "next";
import Link from "next/link";
import { TrendingUp } from "lucide-react";
import AppFooterNav from "@/components/wallet/AppFooterNav";
import AppLogo from "@/components/ui/AppLogo";
import { getAppUrl } from "@/lib/constants/app-url";
import { profitCardData } from "@/lib/og/profit-card-data";
import { STOCK_INVITE_SHARE_BPS } from "@/lib/referral/stock-invite";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

async function read(searchParams: Props["searchParams"]) {
  const params = await searchParams;
  const ref = one(params.ref).toLowerCase();
  const symbol = one(params.s);
  return { ref, symbol, card: await profitCardData(ref, symbol) };
}

const headline = (card: NonNullable<Awaited<ReturnType<typeof read>>["card"]>) =>
  `${card.gainPct >= 0 ? "Up" : "Down"} ${Math.abs(card.gainPct).toFixed(1)}% on ${card.ticker}`;

/** The page a shared profit card opens. The sharer's ?ref= makes them the visitor's inviter (app/providers). */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { ref, symbol, card } = await read(searchParams);
  const title = card ? headline(card) : "Tokenized stocks on Base";
  const description = card
    ? `${card.name}, from real buys on Base. Trade it on Base Analytics.`
    : "Trade tokenized stocks on Base with Base Analytics.";
  const image = card ? `${getAppUrl()}/api/og?v=profit&ref=${ref}&s=${encodeURIComponent(symbol)}` : `${getAppUrl()}/api/og`;
  const images = [{ url: image, width: 1200, height: 630, alt: title }];
  return {
    title: `${title} | Base Analytics`,
    description,
    // Anyone can make these links, so search engines shouldn't list them.
    robots: { index: false },
    openGraph: { title, description, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function GainPage({ searchParams }: Props) {
  const { card } = await read(searchParams);
  const pct = card ? `${card.gainPct >= 0 ? "+" : "−"}${Math.abs(card.gainPct).toFixed(1)}%` : null;
  return (
    <div className="flex min-h-screen flex-col bg-[var(--background)] text-[var(--ink)]">
      <main className="app-container flex-1 py-6 sm:py-10">
        <div className="mx-auto mb-4 w-full max-w-xl">
          <Link href="/" className="inline-flex min-h-11 items-center gap-2 text-sm font-black">
            <AppLogo size="sm" /> Base Analytics
          </Link>
        </div>
        <section className="mx-auto w-full max-w-xl space-y-4 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5">
          {card ? (
            <>
              <h1 className="flex items-center gap-2 text-xl font-black">
                <TrendingUp size={20} aria-hidden className="text-[var(--brand-text)]" /> A friend is {card.gainPct >= 0 ? "up" : "down"} on {card.ticker}
              </h1>
              <p className={`text-5xl font-black tabular-nums ${card.gainPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>{pct}</p>
              <p className="text-sm text-[var(--ink-muted)]">
                {card.name} ({card.symbol}), worked out from their own buys on Base and today&apos;s price on Base. Past results don&apos;t
                predict future ones.
              </p>
              <Link href={`/trade?token=${card.address}`} className="btn-primary flex min-h-12 items-center justify-center rounded-2xl text-[15px] font-bold">
                Trade {card.ticker}
              </Link>
            </>
          ) : (
            <>
              <h1 className="text-xl font-black">Tokenized stocks on Base</h1>
              <p className="text-sm text-[var(--ink-muted)]">This card isn&apos;t available any more: the stock may have been sold. You can still look around.</p>
              <Link href="/explore?list=stocks" className="btn-primary flex min-h-12 items-center justify-center rounded-2xl text-[15px] font-bold">
                See the stocks
              </Link>
            </>
          )}
          <p className="text-xs text-[var(--ink-muted)]">
            You came through a friend&apos;s link: if you trade stocks here, they get {STOCK_INVITE_SHARE_BPS / 100}% of the app&apos;s 0.1% fee. You
            pay the same either way. Not investment advice. Tokenized stocks aren&apos;t available in every region.
          </p>
        </section>
      </main>
      <AppFooterNav />
    </div>
  );
}
