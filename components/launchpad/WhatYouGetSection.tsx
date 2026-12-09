"use client";

import React, { useState } from "react";
import { ShieldCheck, Coins, Lock, Zap, ArrowRight } from "lucide-react";
import FoldBox from "@/components/ui/FoldBox";
import Link from "next/link";

export default function WhatYouGetSection() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <FoldBox
      icon={ShieldCheck}
      title="What you get when launching on Base"
      note="Checked contracts, creator revenue on every trade, and locked liquidity."
      open={isOpen}
      onToggle={() => setIsOpen((prev) => !prev)}
    >
        <div className="grid sm:grid-cols-2 gap-4 text-xs">
          <div className="pop p-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] space-y-1.5">
            <div className="flex items-center gap-2 text-[var(--ink)] font-bold">
              <Coins size={15} className="text-[var(--brand-text)]" />
              <span>Creator revenue</span>
            </div>
            <p className="text-[var(--ink-muted)] leading-relaxed">
              You earn on every token swap on Aerodrome and Uniswap V3, paid instantly on each trade directly to your creator wallet.
            </p>
          </div>

          <div className="pop p-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] space-y-1.5">
            <div className="flex items-center gap-2 text-[var(--ink)] font-bold">
              <Zap size={15} className="text-amber-500" />
              <span>B20 Precompiles &amp; Vanity Salts</span>
            </div>
            <p className="text-[var(--ink-muted)] leading-relaxed">
              Tokens use gas-optimized Base precompile standards. Vanity salt grinding gives your token a recognizable 0xB20… contract prefix on BaseScan at zero extra cost.
            </p>
          </div>

          <div className="pop p-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] space-y-1.5">
            <div className="flex items-center gap-2 text-[var(--ink)] font-bold">
              <Lock size={15} className="text-emerald-500" />
              <span>OpenLaunch Liquidity Locker</span>
            </div>
            <p className="text-[var(--ink-muted)] leading-relaxed">
              Initial liquidity seeded through the launchpad is provably locked in the OpenLaunch smart contract for 30 to 365 days, giving traders rug-pull resistance.
            </p>
          </div>

          <div className="pop p-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] space-y-1.5">
            <div className="flex items-center gap-2 text-[var(--ink)] font-bold">
              <ShieldCheck size={15} className="text-blue-500" />
              <span>Anti-Snipe Block Window</span>
            </div>
            <p className="text-[var(--ink-muted)] leading-relaxed">
              Configurable block window (0–24 blocks) prevents MEV bots and front-runners from draining the initial liquidity pool upon deployment.
            </p>
          </div>

          <div className="sm:col-span-2 pt-2 flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
            <span>Learn more about creator profiles &amp; vesting schedules</span>
            <Link href="/profile" className="text-[var(--brand-text)] font-bold inline-flex items-center gap-1 hover:underline">
              Creator Profile <ArrowRight size={12} />
            </Link>
          </div>
        </div>
    </FoldBox>
  );
}
