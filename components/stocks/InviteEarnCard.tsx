"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Gift } from "lucide-react";
import { STOCK_INVITE_SHARE_BPS, stockInviteLink } from "@/lib/referral/stock-invite";
import type { InvitePayment } from "@/lib/referral/invite-earnings";
import { twitterShare, warpcast } from "@/lib/utils/share";

type Earnings = { ok: true; payments: InvitePayment[]; partial: boolean } | { ok: false; error?: string };

const SHARE_PCT = STOCK_INVITE_SHARE_BPS / 100;
const SHARE_TEXT = "I trade tokenized stocks on Base with Base Analytics. Join with my link:";
const amountText = (n: number) => (n >= 1 ? n.toLocaleString(undefined, { maximumFractionDigits: 4 }) : n.toPrecision(3));

/** Invite link plus what the wallet has earned from invite fees, read from its transfers on Base. */
export default function InviteEarnCard({ walletAddress, bare = false }: { walletAddress: string | null; /** Inside another card: no frame of its own. */ bare?: boolean }) {
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  // Set after mount: the server render has no window, and the two renders must match.
  useEffect(() => setLink(walletAddress ? stockInviteLink(window.location.origin, walletAddress) : null), [walletAddress]);

  const load = useCallback(() => {
    if (!walletAddress) return;
    setEarnings(null);
    fetch(`/api/referral/earnings?address=${walletAddress.toLowerCase()}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<Earnings>)
      .then(setEarnings)
      .catch(() => setEarnings({ ok: false }));
  }, [walletAddress]);

  useEffect(load, [load]);
  useEffect(() => {
    fetch("/api/launchpad/eth-price", { cache: "no-store" })
      .then((r) => r.json() as Promise<{ ethUsd?: number }>)
      .then((d) => setEthUsd(typeof d.ethUsd === "number" && d.ethUsd > 0 ? d.ethUsd : null))
      .catch(() => setEthUsd(null));
  }, []);

  const totals = useMemo(() => {
    if (!earnings?.ok) return [];
    const by = new Map<string, number>();
    for (const p of earnings.payments) by.set(p.symbol, (by.get(p.symbol) ?? 0) + p.amount);
    return [...by].map(([symbol, amount]) => ({
      symbol,
      amount,
      usd: symbol === "USDC" ? amount : symbol === "ETH" && ethUsd ? amount * ethUsd : null,
    }));
  }, [earnings, ethUsd]);

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const button = "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl px-3 text-xs font-bold";

  return (
    <section aria-label="Invite and earn" className={`space-y-3 text-xs text-[var(--ink-muted)] ${bare ? "" : "rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5"}`}>
      <h3 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
        <Gift size={16} aria-hidden className="text-[var(--brand-text)]" /> Invite friends, earn on their stock trades
      </h3>
      <p>
        When someone who joined with your link buys or sells a stock here, you get {SHARE_PCT}% of the app&apos;s 0.1% fee. It is paid
        straight to your wallet in the same trade, with nothing to claim. On a $100 trade that is $0.05.
      </p>

      {!walletAddress ? (
        <p className="font-bold">Connect a wallet to get your invite link.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-h-11 min-w-0 flex-1 truncate rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-3 text-[11px] text-[var(--ink)]">
              {link ?? "…"}
            </code>
            <button type="button" onClick={() => void copy()} className={`${button} bg-[var(--brand)] text-white`}>
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
          {link && (
            <div className="flex flex-wrap gap-2">
              <a href={twitterShare(SHARE_TEXT, link)} target="_blank" rel="noopener noreferrer" className={`${button} border border-[var(--border-subtle)] text-[var(--ink)]`}>
                Share on X
              </a>
              <a href={warpcast(SHARE_TEXT, link)} target="_blank" rel="noopener noreferrer" className={`${button} border border-[var(--border-subtle)] text-[var(--ink)]`}>
                Share on Farcaster
              </a>
            </div>
          )}

          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-3" aria-live="polite">
            <p className="font-bold text-[var(--ink)]">Your invite earnings</p>
            {earnings == null ? (
              <p>Checking Base…</p>
            ) : !earnings.ok ? (
              <p>
                Couldn&apos;t read your earnings just now.{" "}
                <button type="button" onClick={load} className="min-h-11 cursor-pointer font-bold underline">
                  Try again
                </button>
              </p>
            ) : totals.length === 0 ? (
              <p>Nothing yet. Earnings show here after a friend you invited makes a stock trade.</p>
            ) : (
              <>
                <ul className="mt-1 space-y-1 tabular-nums">
                  {totals.map((t) => (
                    <li key={t.symbol} className="flex justify-between gap-3">
                      <span className="font-black text-[var(--ink)]">
                        {amountText(t.amount)} {t.symbol}
                      </span>
                      <span>{t.usd == null ? "—" : `$${t.usd.toFixed(2)}`}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-1">
                  From {earnings.payments.length} trade{earnings.payments.length === 1 ? "" : "s"}
                  {earnings.partial ? " (your latest ones only)" : ""}. Each one is a public transfer on Base.
                </p>
              </>
            )}
          </div>
          <p className="text-[11px]">
            A friend counts as yours if your link is the first invite link they open. You can&apos;t invite yourself. Add this app in the
            Base app and turn on notifications to hear each time you earn.
          </p>
        </>
      )}
      <TopInviters />
    </section>
  );
}

type Board = { ok: true; rows: Array<{ wallet: string; usd: number }> } | { ok: false };

/** This week's top inviters. Hidden until the board has someone on it, and when it can't be read. */
function TopInviters() {
  const [board, setBoard] = useState<Board | null>(null);
  useEffect(() => {
    fetch("/api/referral/board")
      .then((r) => r.json() as Promise<Board>)
      .then(setBoard)
      .catch(() => setBoard({ ok: false }));
  }, []);
  if (!board?.ok || board.rows.length === 0) return null;
  return (
    <div className="rounded-2xl border border-[var(--border-subtle)] p-3">
      <p className="font-bold text-[var(--ink)]">Top inviters this week</p>
      <ol className="mt-1 space-y-1 tabular-nums">
        {board.rows.map((r, i) => (
          <li key={r.wallet} className="flex justify-between gap-3">
            <span>
              {i + 1}. <span className="font-mono text-[var(--ink)]">{r.wallet}</span>
            </span>
            <span className="font-bold text-[var(--ink)]">{r.usd < 0.01 ? "under $0.01" : `$${r.usd.toFixed(2)}`}</span>
          </li>
        ))}
      </ol>
      <p className="mt-1 text-[11px]">Invite fees from trades made in this app since Monday (UTC), each checked on Base.</p>
    </div>
  );
}
