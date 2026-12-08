import Link from "next/link";
import { CheckCircle2, ExternalLink, X } from "lucide-react";
import { formatTokenAmount } from "@/lib/launchpad/format";

export interface FinishedTrade {
  paid: string;
  paidSymbol: string;
  symbol: string;
  decimals: number;
  /** Null while being read, or if it couldn't be read. */
  got: bigint | null;
  holding: bigint | null;
  reading: boolean;
}

/** Shown after a swap: what went out, what came in, what you now hold, and a way straight back out. */
export default function TradeSummary({
  trade,
  holdingUsd,
  wallet,
  onSell,
  onClose,
  autoInvestToken,
}: {
  trade: FinishedTrade;
  holdingUsd: number | null;
  wallet: string;
  /** Left out when what arrived is money (USDC or ETH) and there is nothing to sell. */
  onSell?: () => void;
  onClose: () => void;
  /** A stock just bought: offer to keep buying it on a schedule. */
  autoInvestToken?: string;
}) {
  const amount = (v: bigint | null) => (v == null ? (trade.reading ? "…" : "—") : formatTokenAmount(v, trade.decimals));
  return (
    <div role="status" className="space-y-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-[var(--ink)]">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 font-bold text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 size={15} /> Confirmed on Base
        </span>
        <button type="button" aria-label="Dismiss trade summary" onClick={onClose} className="tap-target cursor-pointer text-[var(--ink-muted)]">
          <X size={14} />
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums">
        <dt className="text-[var(--ink-muted)]">You paid</dt>
        <dd className="text-right font-semibold">{trade.paid} {trade.paidSymbol}</dd>
        <dt className="text-[var(--ink-muted)]">{trade.symbol === "ETH" ? "Gained after network fee" : "You received"}</dt>
        <dd className="text-right font-semibold">{amount(trade.got)} {trade.symbol}</dd>
        <dt className="text-[var(--ink-muted)]">You now hold</dt>
        <dd className="text-right font-semibold">
          {amount(trade.holding)} {trade.symbol}
          {holdingUsd != null && <span className="text-[var(--ink-muted)]"> (about {holdingUsd.toLocaleString("en-US", { style: "currency", currency: "USD" })})</span>}
        </dd>
      </dl>
      {onSell && trade.got != null && (
        <button type="button" onClick={onSell} className="min-h-11 w-full cursor-pointer rounded-xl border border-rose-500/40 font-bold text-rose-600 dark:text-rose-400">
          Sell what you just bought
        </button>
      )}
      {autoInvestToken && trade.got != null && (
        <Link href={`/swap?mode=recurring&token=${autoInvestToken}`} className="flex min-h-11 items-center justify-center rounded-xl border border-[var(--brand)] font-bold text-[var(--brand-text)]">
          Buy {trade.symbol} every week with Auto-invest
        </Link>
      )}
      {trade.symbol === "USDC" && (
        <Link href="/lend?view=portfolio" className="flex min-h-11 items-center justify-center rounded-xl border border-[var(--brand)] font-bold text-[var(--brand-text)]">
          Earn on this USDC
        </Link>
      )}
      <a href={`https://basescan.org/address/${wallet}#tokentxns`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold underline hover:opacity-80">
        BaseScan <ExternalLink size={12} />
      </a>
    </div>
  );
}
