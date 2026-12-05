"use client";

import { useEffect, useState } from "react";
import { ExternalLink, Gift } from "lucide-react";
import { rewardsUsd, type WaitingReward } from "@/lib/lending/merkl-rewards";

const usd = (n: number | null) => (n == null ? "—" : n > 0 && n < 0.01 ? "under $0.01" : n.toLocaleString("en-US", { style: "currency", currency: "USD" }));

/** Earn rewards are paid through Merkl and sit there until claimed, so say what is waiting. Claiming happens on Merkl. */
export default function WaitingRewards({ wallet, version }: { wallet: string; version: number }) {
  const [state, setState] = useState<{ wallet: string; rewards: WaitingReward[] | null } | null>(null);

  useEffect(() => {
    let alive = true;
    const done = (rewards: WaitingReward[] | null) => alive && setState({ wallet, rewards });
    fetch(`/api/stocks/rewards?address=${wallet}`, { signal: AbortSignal.timeout(30_000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { rewards: WaitingReward[] }) => done(j.rewards))
      .catch(() => done(null));
    return () => {
      alive = false;
    };
  }, [wallet, version]);

  if (state?.wallet !== wallet) return null;
  const { rewards } = state;
  if (rewards && rewards.length === 0) return null;

  return (
    <section aria-label="Rewards waiting" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 text-xs text-[var(--ink-muted)]">
      <div className="flex min-w-0 items-start gap-2">
        <Gift size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--brand-text)]" />
        {rewards ? (
          <p className="tabular-nums">
            <span className="block text-sm font-black text-[var(--ink)]">Rewards to claim: {usd(rewardsUsd(rewards, "claimable"))}</span>
            {usd(rewardsUsd(rewards, "pending"))} more on the way · {[...new Set(rewards.map((r) => r.symbol))].join(", ")} · all Merkl campaigns on Base
          </p>
        ) : (
          <p>Rewards to claim: — (couldn&apos;t read Merkl just now)</p>
        )}
      </div>
      <a href={`https://app.merkl.xyz/users/${wallet}`} target="_blank" rel="noreferrer" className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-[var(--brand)] px-3.5 font-bold text-[var(--brand-text)]">
        Claim on Merkl <ExternalLink size={12} />
      </a>
    </section>
  );
}
