"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { LaunchedToken } from "@/lib/launchpad/types";
import type { TokenMarketSummary } from "@/lib/launchpad/dexscreener";
import type { CreatorProfile } from "@/lib/launchpad/creator-profile-types";
import type { CreatorRevenueSummary } from "@/lib/launchpad/fee-ledger";
import { fetchLaunchpadTokens } from "@/lib/api/launchpad-client";
import { fetchMarketData } from "@/lib/api/launchpad-market-client";
import { patchCreatorProfileCache } from "@/hooks/useCreatorProfile";
import SiweSignInBanner from "@/components/wallet/SiweSignInBanner";
import LaunchPromoBanner from "@/components/profile/LaunchPromoBanner";
import ProfileHeader from "@/components/profile/ProfileHeader";
import CreatorStats from "@/components/profile/CreatorStats";
import ProfileTabs from "@/components/profile/ProfileTabs";
import DailyActionsPanel from "@/components/profile/DailyActionsPanel";
import {
  LAUNCHPAD_PLATFORM_FEE_BPS,
} from "@/lib/constants/launchpad";
import { FEE_SHARE_CREATOR_BPS } from "@/lib/launchpad/fee-split";
import LinkedAccounts from "@/components/drops/LinkedAccounts";
import InviteEarnCard, { InviteStrip } from "@/components/stocks/InviteEarnCard";
import ProfileStocks, { usd, useProfileStocks } from "@/components/profile/ProfileStocks";

function estimateCreatorEthFromVolume(volumeUsd: number, ethUsd: number): number {
  const feePct = LAUNCHPAD_PLATFORM_FEE_BPS / 10000;
  const creatorPct = FEE_SHARE_CREATOR_BPS / 10000;
  return ethUsd > 0 ? (volumeUsd * feePct * creatorPct) / ethUsd : 0;
}

export default function CreatorProfilePanel({
  address,
  onOpenToken,
  connectedAddress,
  onConnect,
  siweAuthenticated = false,
  siweSigningIn = false,
  onSiweSignIn,
  connType = null,
}: {
  /** How the wallet is connected (used to sign in before linking accounts). */
  connType?: import("@/hooks/useWalletApp").WalletAppState["connType"];
  address: string;
  onOpenToken?: (token: LaunchedToken) => void;
  connectedAddress?: string | null;
  onConnect?: () => void;
  siweAuthenticated?: boolean;
  siweSigningIn?: boolean;
  onSiweSignIn?: () => void | Promise<boolean | void>;
}) {
  const [tokens, setTokens] = useState<LaunchedToken[]>([]);
  const [markets, setMarkets] = useState<Record<string, TokenMarketSummary>>({});
  const [profile, setProfile] = useState<CreatorProfile | null>(null);
  const [creatorRevenue, setCreatorRevenue] = useState<CreatorRevenueSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [ethUsd, setEthUsd] = useState(0);

  useEffect(() => {
    void fetch("/api/launchpad/eth-price", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { ethUsd?: number }) => setEthUsd(d.ethUsd ?? 0))
      .catch(() => {});
  }, []);

  const creator = address.toLowerCase();
  const isOwner = connectedAddress?.toLowerCase() === creator;

  useEffect(() => {
    void Promise.all([
      fetchLaunchpadTokens(),
      fetchMarketData(),
      fetch(`/api/creator/${creator}/profile`, { cache: "no-store" }).then((r) =>
        r.ok ? r.json() : { profile: null }
      ),
      fetch(`/api/launchpad/fees?creator=${creator}`, { cache: "no-store" }).then((r) =>
        r.ok ? r.json() : { summary: null }
      ),
    ])
      .then(([data, marketData, profileRes, creatorRev]) => {
        setTokens(data.tokens.filter((t) => t.creator.toLowerCase() === creator));
        setMarkets(marketData.markets);
        setProfile(profileRes.profile ?? { address: creator, createdAt: 0, updatedAt: 0 });
        setCreatorRevenue(creatorRev.summary ?? null);
      })
      .finally(() => setLoading(false));
  }, [creator]);

  const stats = useMemo(() => {
    let totalVol = 0;
    let totalMcap = 0;
    for (const t of tokens) {
      const m = markets[t.address.toLowerCase()];
      totalVol += m?.volume24h ?? 0;
      totalMcap += m?.marketCap ?? 0;
    }
    return { launches: tokens.length, totalVol, totalMcap };
  }, [tokens, markets]);

  const estimatedEth = useMemo(() => {
    if (creatorRevenue && creatorRevenue.eventCount > 0) {
      return Number(BigInt(creatorRevenue.totalShare)) / 1e18;
    }
    return estimateCreatorEthFromVolume(stats.totalVol, ethUsd);
  }, [creatorRevenue, stats.totalVol, ethUsd]);

  const earningsDisplay = useMemo(() => {
    if (creatorRevenue && creatorRevenue.eventCount > 0) {
      return `${estimatedEth.toFixed(4)} ETH`;
    }
    if (stats.totalVol > 0) {
      if (!(ethUsd > 0)) return "—";
      return `~${estimatedEth.toFixed(4)} ETH`;
    }
    return "0 ETH";
  }, [creatorRevenue, stats.totalVol, estimatedEth, ethUsd]);

  const onProfileSaved = useCallback((next: CreatorProfile) => {
    patchCreatorProfileCache(next);
    setProfile(next);
  }, []);

  const header = (sections?: React.ReactNode, banner = false) => (
    <ProfileHeader
      address={address}
      profile={profile}
      isOwner={isOwner}
      onProfileSaved={onProfileSaved}
      siweAuthenticated={siweAuthenticated}
      onSiweSignIn={onSiweSignIn}
      banner={banner}
    >
      {sections}
    </ProfileHeader>
  );
  const launches = (
    <>
      <CreatorStats
        address={address}
        loading={loading}
        launches={stats.launches}
        earningsDisplay={earningsDisplay}
        isEstimatedEarnings={creatorRevenue?.estimated || creatorRevenue?.eventCount === 0}
        volume24h={stats.totalVol}
        totalMcap={stats.totalMcap}
        isOwner={isOwner}
      />
      <ProfileTabs tokens={tokens} markets={markets} creatorRevenue={creatorRevenue} address={address} isOwner={isOwner} loading={loading} onOpenToken={onOpenToken} />
    </>
  );

  // A visitor sees the public creator page.
  if (!isOwner) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 w-full min-w-0">
        <LaunchPromoBanner />
        {header()}
        {launches}
      </div>
    );
  }

  // The owner's page: a blue banner with who they are, their stocks total, invite earnings and the invite link,
  // then their stocks as tiles across the page (each with Share). How invites pay, linked accounts and the
  // daily actions share one row; launches come last.
  return (
    <div className="mx-auto max-w-6xl space-y-6 w-full min-w-0">
      {!siweAuthenticated && connectedAddress && onSiweSignIn && (
        <SiweSignInBanner walletAddress={connectedAddress} authenticated={false} signingIn={siweSigningIn} onSignIn={onSiweSignIn} />
      )}
      <OwnerTop wallet={creator} header={header} />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <InviteEarnCard walletAddress={creator} about />
        <LinkedAccounts address={connectedAddress ?? null} connType={connType} title="Linked accounts" />
        <details className="group rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)]">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-4 text-sm font-bold text-[var(--ink)]">
            Daily check-in, boost, GM and GN
            <span aria-hidden className="text-[var(--ink-muted)] transition group-open:rotate-180">⌄</span>
          </summary>
          <div className="p-2 pt-0">
            <DailyActionsPanel onRequestConnect={onConnect} />
          </div>
        </details>
      </div>
      <section aria-label="Your token launches" className="space-y-6 w-full min-w-0">
        <h2 className="text-base font-black text-[var(--ink)]">Your token launches</h2>
        <LaunchPromoBanner />
        {launches}
      </section>
    </div>
  );
}

/** The banner and the stock tiles, which share one read of the wallet (only on the owner's page). */
function OwnerTop({ wallet, header }: { wallet: string; header: (sections: React.ReactNode, banner: boolean) => React.ReactNode }) {
  const stocks = useProfileStocks(wallet);
  const count = stocks.stocks.length;
  return (
    <>
      {header(
        <div className="grid items-center gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <div className="min-w-0 text-xs text-[var(--ink-muted)]" aria-live="polite">
            <p className="font-bold text-[var(--ink)]">Your stocks</p>
            <p className="text-2xl font-black tabular-nums text-[var(--ink)]">{stocks.unread || (stocks.loading && count === 0) ? "—" : usd(stocks.total)}</p>
            <p>{stocks.loading && count === 0 ? "Reading your wallet…" : stocks.unread ? "Couldn't read your wallet just now." : `${count} stock${count === 1 ? "" : "s"}`}</p>
          </div>
          <InviteStrip walletAddress={wallet} />
        </div>,
        true
      )}
      <ProfileStocks data={stocks} />
    </>
  );
}
