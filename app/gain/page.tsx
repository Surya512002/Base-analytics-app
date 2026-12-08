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
  const tx = one(params.tx).toLowerCase();
  return { ref, symbol, tx, card: await profitCardData(ref, symbol, tx) };
}

type Card = NonNullable<Awaited<ReturnType<typeof read>>["card"]>;

const signed = (card: Card) => `${card.gainPct >= 0 ? "+" : "−"}${Math.abs(card.gainPct).toFixed(1)}%`;
const headline = (card: Card) =>
  card.kind === "portfolio" ? `Stock portfolio ${signed(card)}` : card.kind === "sale" ? `Sold ${card.ticker} at ${signed(card)}` : `${card.gainPct >= 0 ? "Up" : "Down"} ${Math.abs(card.gainPct).toFixed(1)}% on ${card.ticker}`;
/** What the visitor reads above the number: about a friend, so not the sharer's own words. */
const friendLine = (card: Card) => {
  const up = card.gainPct >= 0;
  if (card.kind === "portfolio") return `A friend's stock portfolio is ${up ? "up" : "down"}`;
  if (card.kind === "sale") return `A friend sold ${card.ticker} at a ${up ? "gain" : "loss"}`;
  return `A friend is ${up ? "up" : "down"} on ${card.ticker}`;
};

/** The page a shared profit card opens. The sharer's ?ref= makes them the visitor's inviter (app/providers). */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { ref, symbol, tx, card } = await read(searchParams);
  const title = card ? headline(card) : "Tokenized stocks on Base";
  const description = card
    ? `${card.kind === "portfolio" ? `${card.count} tokenized stocks` : card.name}, from real trades on Base. Trade on Base Analytics.`
    : "Trade tokenized stocks on Base with Base Analytics.";
  const image = card ? `${getAppUrl()}/api/og?v=profit&ref=${ref}&s=${encodeURIComponent(symbol)}${tx ? `&tx=${tx}` : ""}` : `${getAppUrl()}/api/og`;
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
  const pct = card ? signed(card) : null;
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
                <TrendingUp size={20} aria-hidden className="text-[var(--brand-text)]" /> {friendLine(card)}
              </h1>
              <p className={`text-5xl font-black tabular-nums ${card.gainPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>{pct}</p>
              <p className="text-sm text-[var(--ink-muted)]">
                {card.kind === "portfolio"
                  ? `${card.count} tokenized stock${card.count === 1 ? "" : "s"}, worked out from their own buys on Base and today's prices on Base.`
                  : card.kind === "sale"
                    ? `${card.name} (${card.symbol}): what one sale on Base paid against what they had paid for those shares.`
                    : `${card.name} (${card.symbol}), worked out from their own buys on Base and today's price on Base.`}{" "}
                Past results don&apos;t predict future ones.
              </p>
              <Link
                href={card.kind === "portfolio" ? "/explore?list=stocks" : `/trade?token=${card.address}`}
                className="btn-primary flex min-h-12 items-center justify-center rounded-2xl text-[15px] font-bold"
              >
                {card.kind === "portfolio" ? "See the stocks" : `Trade ${card.ticker}`}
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
