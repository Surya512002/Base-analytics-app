"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Wallet } from "lucide-react";
import VoucherGiftHero from "@/components/voucher/VoucherGiftHero";
import VoucherHowItWorks from "@/components/voucher/VoucherHowItWorks";
import DropsLink from "@/components/voucher/DropsLink";
import { parseCampaignLink } from "@/lib/voucher/campaign";
import { PILL, PILL_MAIN } from "@/components/profile/ProfileBox";

/** Vouchers before a wallet is connected: what it does, and the next step. */
export default function VoucherGuestView({ onConnect }: { onConnect: () => void }) {
  const router = useRouter();
  // Someone who opened a shared gift link needs to hear that first.
  const [hasGift, setHasGift] = useState(false);
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    setHasGift(Boolean(parseCampaignLink({ pathname, search, hash }).campaignId));
  }, []);

  return (
    <div className="space-y-5 pb-12">
      {hasGift || <VoucherGiftHero view="create" onNavigate={(v) => (v === "redeem" ? router.push("/redeem") : onConnect())} />}
      <section className="pulse-surface flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-7">
        <div>
          <h2 className="text-lg font-black text-[var(--ink)]">{hasGift ? "You've been sent a gift" : "Connect a wallet to send or claim gifts"}</h2>
          <p className="text-xs text-[var(--ink-muted)]">
            {hasGift ? "Connect a wallet on Base to claim it." : "Got a card ID and secret? You can start claiming on the redeem page."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onConnect} className={`${PILL_MAIN} cursor-pointer`}>
            <Wallet size={15} aria-hidden /> Connect wallet
          </button>
          {!hasGift && (
            <button type="button" onClick={() => router.push("/redeem")} className={`${PILL} cursor-pointer`}>
              Redeem a card
            </button>
          )}
        </div>
      </section>

      {hasGift && <VoucherGiftHero view="create" onNavigate={onConnect} />}
      {!hasGift && <DropsLink />}
      <VoucherHowItWorks />
    </div>
  );
}
