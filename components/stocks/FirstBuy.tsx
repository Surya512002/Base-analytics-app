import Link from "next/link";
import { Sparkles } from "lucide-react";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { BASE_OFFICIAL_STOCKS } from "@/lib/stocks/base-verified";
import { buildSwapLink } from "@/lib/swap/swap-link";

/** Well-known names a first-timer recognises; whichever of them are live on Base. */
const PICKS = ["NVDA", "AAPL", "TSLA"]
  .map((t) => BASE_OFFICIAL_STOCKS.find((s) => s.symbol.toUpperCase().replace(/C$/, "") === t))
  .filter((s): s is (typeof BASE_OFFICIAL_STOCKS)[number] => Boolean(s));

/** For a wallet with no stocks: one clear way to start small, paid in USDC. The swap still shows the live quote to confirm. */
export default function FirstBuy() {
  return (
    <div className="space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5">
      <h3 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
        <Sparkles size={15} aria-hidden className="text-[var(--brand-text)]" /> Your first stock, with $5
      </h3>
      <ol className="list-decimal space-y-1 pl-5 text-xs text-[var(--ink-muted)]">
        <li>Have at least $5 of USDC on Base in this wallet.</li>
        <li>Pick a stock. The swap opens with $5 filled in and shows the live price.</li>
        <li>Check the quote and confirm. You can sell any time.</li>
      </ol>
      <div className="grid gap-2 sm:grid-cols-3">
        {PICKS.map((s) => (
          <Link
            key={s.address}
            href={buildSwapLink({ buy: s.address, sell: USDC_BASE, amount: "5" })}
            className="flex min-h-12 items-center justify-center rounded-2xl border border-[var(--brand)] text-sm font-bold text-[var(--brand-text)] hover:bg-[var(--brand-soft)]"
          >
            $5 of {s.symbol.replace(/c$/, "")}
          </Link>
        ))}
      </div>
      <p className="text-[11px] text-[var(--ink-muted)]">
        These are just well-known names, not advice. <Link href="/explore?list=stocks" className="font-bold underline">See every stock</Link>. Tokenized stocks aren&apos;t available in every region.
      </p>
    </div>
  );
}
