"use client";

import { useCallback, useEffect, useState } from "react";
import { Gift } from "lucide-react";
import { STOCK_INVITE_SHARE_BPS, stockInviteLink } from "@/lib/referral/stock-invite";
import type { InvitePayment } from "@/lib/referral/invite-earnings";
import { twitterShare, warpcast } from "@/lib/utils/share";

type Earnings = { ok: true; payments: InvitePayment[]; partial: boolean; usd: number; unpriced: number } | { ok: false; error?: string };

const SHARE_PCT = STOCK_INVITE_SHARE_BPS / 100;
const SHARE_TEXT = "I trade tokenized stocks on Base with Base Analytics. Join with my link:";
const money = (n: number) => (n > 0 && n < 0.01 ? "under $0.01" : n.toLocaleString("en-US", { style: "currency", currency: "USD" }));
const button = "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl px-3 text-xs font-bold";

/** What the wallet has earned from invite fees, read from its transfers on Base. */
function useInviteEarnings(walletAddress: string | null) {
  const [earnings, setEarnings] = useState<Earnings | null>(null);
  const load = useCallback(() => {
    if (!walletAddress) return;
    setEarnings(null);
    fetch(`/api/referral/earnings?address=${walletAddress.toLowerCase()}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<Earnings>)
      .then(setEarnings)
      .catch(() => setEarnings({ ok: false }));
  }, [walletAddress]);
  useEffect(load, [load]);
  return { earnings, load };
}

/** The wallet's invite link and a copy action. */
function useInviteLink(walletAddress: string | null) {
  const [copied, setCopied] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  // Set after mount: the server render has no window, and the two renders must match.
  useEffect(() => setLink(walletAddress ? stockInviteLink(window.location.origin, walletAddress) : null), [walletAddress]);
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
  return { link, copied, copy };
}

function ShareLinks({ link, className }: { link: string; className: string }) {
  return (
    <>
      <a href={twitterShare(SHARE_TEXT, link)} target="_blank" rel="noopener noreferrer" className={className}>
        Share on X
      </a>
      <a href={warpcast(SHARE_TEXT, link)} target="_blank" rel="noopener noreferrer" className={className}>
        Share on Farcaster
      </a>
    </>
  );
}

function EarningsText({ earnings, load, emptyText }: ReturnType<typeof useInviteEarnings> & { emptyText: string }) {
  if (earnings == null) return <p>Checking Base…</p>;
  if (!earnings.ok)
    return (
      <p>
        Couldn&apos;t read your earnings just now.{" "}
        <button type="button" onClick={load} className="min-h-11 cursor-pointer font-bold underline">
          Try again
        </button>
      </p>
    );
  if (earnings.payments.length === 0) return <p>{emptyText}</p>;
  return (
    <>
      <p className="text-2xl font-black tabular-nums text-[var(--ink)]">{earnings.usd > 0 ? money(earnings.usd) : "—"}</p>
      <p>
        From {earnings.payments.length} trade{earnings.payments.length === 1 ? "" : "s"}
        {earnings.partial ? " (your latest ones only)" : ""}
        {earnings.unpriced ? `, ${earnings.unpriced} with no live price right now` : ""}.
      </p>
    </>
  );
}

/**
 * The invite part of the owner's blue profile banner: earnings at a glance and the link one tap away.
 * Sits beside the stocks total in the banner, so it is drawn for a solid blue background.
 */
export function InviteStrip({ walletAddress }: { walletAddress: string }) {
  const earned = useInviteEarnings(walletAddress);
  const { link, copied, copy } = useInviteLink(walletAddress);
  return (
    <>
      <div className="min-w-0 text-xs text-[var(--ink-muted)]" aria-live="polite">
        <p className="font-bold text-[var(--ink)]">Invite earnings</p>
        <EarningsText {...earned} emptyText="Nothing yet. Share your link to start." />
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-1 lg:justify-end">
        <button type="button" onClick={() => void copy()} disabled={!link} className={`${button} bg-white text-[#0B1F4D]`}>
          {copied ? "Copied" : "Copy invite link"}
        </button>
        {link && <ShareLinks link={link} className={`${button} border border-[var(--border-strong)] text-[var(--ink)]`} />}
      </div>
    </>
  );
}

/**
 * Invite link plus what the wallet has earned from invite fees, read from its transfers on Base.
 * `about` shows only how it works and the top inviters, unframed, for a page whose banner already has the link and earnings.
 */
export default function InviteEarnCard({ walletAddress, about = false }: { walletAddress: string | null; about?: boolean }) {
  return (
    <section aria-label="Invite and earn" className={`space-y-3 text-xs text-[var(--ink-muted)] ${about ? "" : "rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5"}`}>
      {!about && (
        <h3 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
          <Gift size={16} aria-hidden className="text-[var(--brand-text)]" /> Invite friends, earn on their stock trades
        </h3>
      )}
      <p>
        When someone who joined with your link buys or sells a stock here, you get {SHARE_PCT}% of the app&apos;s 0.1% fee. It is paid
        straight to your wallet in the same trade, with nothing to claim. On a $100 trade that is $0.05.
      </p>
      {!about && (!walletAddress ? <p className="font-bold">Connect a wallet to get your invite link.</p> : <LinkAndEarnings walletAddress={walletAddress} />)}
      <p className="text-[11px]">
        A friend counts as yours if your link is the first invite link they open. You can&apos;t invite yourself. Add this app in the Base
        app and turn on notifications to hear each time you earn.
      </p>
      <TopInviters />
    </section>
  );
}

function LinkAndEarnings({ walletAddress }: { walletAddress: string }) {
  const earned = useInviteEarnings(walletAddress);
  const { link, copied, copy } = useInviteLink(walletAddress);
  return (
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
          <ShareLinks link={link} className={`${button} border border-[var(--border-subtle)] text-[var(--ink)]`} />
        </div>
      )}
      <div className="space-y-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-3" aria-live="polite">
        <p className="font-bold text-[var(--ink)]">Your invite earnings</p>
        <EarningsText {...earned} emptyText="Nothing yet. Earnings show here after a friend you invited makes a stock trade." />
      </div>
    </>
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
