"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, Coins, Rocket, Sparkles, X } from "lucide-react";
import type { AppTab } from "@/hooks/useWalletApp";
import BodyPortal from "@/components/ui/BodyPortal";

const TOUR_KEY = "base_onboarding_done_v7";

const STEPS: {
  icon: React.ReactNode;
  title: string;
  body: string;
  tab?: AppTab;
}[] = [
  {
    icon: <Rocket size={20} className="text-emerald-400" />,
    title: "Explore & trade on Base",
    body: "Search tokens, compare Uniswap vs Aerodrome routes, and swap without leaving the app.",
    tab: "launchpad",
  },
  {
    icon: <Coins size={20} className="text-blue-400" />,
    title: "Tokenized Stocks & Lending",
    body: "Browse Coinbase Tokenized Stocks (NVDAc, AAPLc) and compare Morpho, Aave & Euler loan yields.",
    tab: "lend",
  },
  {
    icon: <ArrowLeftRight size={20} className="text-purple-400" />,
    title: "Launch with Creator Revenue",
    body: "Launch B20 vanity tokens, meme coins, or stock-paired memestocks with automatic creator revenue on every swap.",
    tab: "launchpad",
  },
  {
    icon: <Sparkles size={20} className="text-amber-400" />,
    title: "Gift crypto with vouchers",
    body: "Create USDC or ETH gift cards on Base — share a link and recipients redeem in one tap.",
    tab: "basehub",
  },
];

interface OnboardingTourProps {
  onNavigate: (tab: AppTab) => void;
  /** Wait until real wallet metrics are loaded before showing the tour. */
  ready?: boolean;
}

export default function OnboardingTour({ onNavigate, ready = false }: OnboardingTourProps) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!ready) return;
    if (typeof window !== "undefined" && !localStorage.getItem(TOUR_KEY)) {
      setOpen(true);
    }
  }, [ready]);

  useEffect(() => {
    if (open) onNavigate(STEPS[step].tab ?? "launchpad");
  }, [open, step, onNavigate]);

  const close = () => {
    localStorage.setItem(TOUR_KEY, "1");
    setOpen(false);
    onNavigate("launchpad");
  };

  const next = () => {
    const s = STEPS[step];
    if (s.tab) onNavigate(s.tab);
    if (step >= STEPS.length - 1) {
      close();
      return;
    }
    setStep((n) => n + 1);
  };

  if (!open) return null;

  const current = STEPS[step];

  return (
    <BodyPortal><div className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain">
      <div className="absolute inset-0 bg-[var(--bg-deep)]/80 backdrop-blur-md" onClick={close} />
      <div
        className="relative w-full max-w-md elegant-panel rounded-3xl border border-[var(--border-strong)] overflow-hidden tab-content-enter my-auto"
        style={{
          marginBottom: "calc(env(safe-area-inset-bottom, 0px) + 0.5rem)",
          maxHeight:
            "calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 1.5rem)",
        }}
      >
        <button
          type="button"
          onClick={close}
          className="absolute top-3 right-3 p-2 rounded-xl bg-[var(--surface-2)] text-[var(--ink-muted)] hover:text-[var(--ink)] z-10"
          aria-label="Close tour"
        >
          <X size={16} />
        </button>
        <div className="p-5 pt-8 sm:p-6 sm:pt-8 overflow-y-auto overscroll-contain max-h-[inherit]">
          <p className="section-eyebrow flex items-center gap-2">
            <Sparkles size={11} /> Launchpad · Step {step + 1}/{STEPS.length}
          </p>
          <div className="w-12 h-12 rounded-2xl bg-[var(--surface-2)] border border-[var(--border-subtle)] flex items-center justify-center mt-4 mb-4">
            {current.icon}
          </div>
          <h2 className="text-xl font-black text-[var(--ink)]">{current.title}</h2>
          <p className="text-sm text-[var(--ink-muted)] mt-2 leading-relaxed">{current.body}</p>
          <div className="flex gap-2 mt-6">
            <button type="button" onClick={close} className="flex-1 py-3 rounded-xl text-sm font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
              Skip
            </button>
            <button type="button" onClick={next} className="flex-1 py-3 rounded-xl text-sm font-black btn-primary">
              {step >= STEPS.length - 1 ? "Start launching →" : "Next →"}
            </button>
          </div>
        </div>
      </div>
    </div></BodyPortal>
  );
}
