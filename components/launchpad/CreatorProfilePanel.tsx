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
import ProfileHeader, { profileCompletion } from "@/components/profile/ProfileHeader";
import ProfileBox, { CELL, CELLS, PILL_MAIN } from "@/components/profile/ProfileBox";
import Link from "next/link";
import { ChevronDown, Rocket } from "lucide-react";
import { formatUsd } from "@/lib/launchpad/format";
import { STOCK_INVITE_SHARE_BPS } from "@/lib/referral/stock-invite";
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

const FEE_SHARE_INVITE_PCT = STOCK_INVITE_SHARE_BPS / 100;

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

  // The owner's page, every part in a box laid out like the blue banner: who they are with their stocks total,
  // invite earnings and invite link; their stocks; their token launches; and, folded at the bottom, the extras.
  const completion = profileCompletion(profile);
  const launchStats = [
    { label: "Launches", value: String(stats.launches) },
    { label: "Creator earnings", value: earningsDisplay || "0 ETH", note: earningsDisplay.startsWith("~") ? "Estimated from volume" : "Paid on every swap" },
    { label: "24h volume", value: stats.totalVol > 0 ? formatUsd(stats.totalVol) : "$0.00" },
    { label: "Total market cap", value: stats.totalMcap > 0 ? formatUsd(stats.totalMcap) : "$0.00" },
  ];
  return (
    <div className="mx-auto max-w-6xl space-y-6 w-full min-w-0">
      {!siweAuthenticated && connectedAddress && onSiweSignIn && (
        <SiweSignInBanner walletAddress={connectedAddress} authenticated={false} signingIn={siweSigningIn} onSignIn={onSiweSignIn} />
      )}
      <OwnerTop wallet={creator} header={header} />

      <ProfileBox
        title="Your token launches"
        note={loading ? "Reading your launches…" : stats.launches === 0 ? "Launch a token and earn on every swap of it." : `${stats.launches} token${stats.launches === 1 ? "" : "s"} launched`}
        actions={
          <Link href="/explore?create=true" className={PILL_MAIN}>
            <Rocket size={14} aria-hidden /> Launch a token
          </Link>
        }
      >
        <ul className={`${CELLS} grid-cols-2 lg:grid-cols-4`}>
          {launchStats.map((s) => (
            <li key={s.label} className={CELL}>
              <span className="text-xs font-bold text-[var(--ink-muted)]">{s.label}</span>
              <span className="truncate text-xl font-black tabular-nums text-[var(--ink)]">{loading ? "—" : s.value}</span>
              {s.note && <span className="text-[11px] text-[var(--ink-dim)]">{s.note}</span>}
            </li>
          ))}
        </ul>
        {(loading || stats.launches > 0) && (
          <div className="mt-5">
            <ProfileTabs tokens={tokens} markets={markets} creatorRevenue={creatorRevenue} address={address} isOwner={isOwner} loading={loading} onOpenToken={onOpenToken} />
          </div>
        )}
      </ProfileBox>

      <ProfileBox title="More" note="How invites pay you, daily check-in, linked accounts and your profile.">
        <div className="divide-y divide-[var(--border-subtle)]">
          <MoreRow title="How invites pay you" note={`${FEE_SHARE_INVITE_PCT}% of the fee on friends' stock trades`}>
            <InviteEarnCard walletAddress={creator} about />
          </MoreRow>
          <MoreRow title="Daily check-in, boost, GM and GN">
            <DailyActionsPanel onRequestConnect={onConnect} />
          </MoreRow>
          {connectedAddress && (
            <MoreRow title="Linked accounts" note="X, Discord and Telegram">
              <LinkedAccounts address={connectedAddress} connType={connType} title="Linked accounts" />
            </MoreRow>
          )}
          <MoreRow title="Your profile" note={completion === 100 ? "Complete" : `${completion}% complete. Add a photo, name, bio and a social link.`}>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
              <div className="h-full rounded-full bg-[var(--brand)]" style={{ width: `${completion}%` }} />
            </div>
            <p className="mt-2 text-xs text-[var(--ink-muted)]">Use Edit profile in the blue box at the top. A full profile helps traders find and trust you.</p>
          </MoreRow>
        </div>
      </ProfileBox>
    </div>
  );
}

/** One folded row of the More box. */
function MoreRow({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <details className="group py-1">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold text-[var(--ink)]">
        <span className="min-w-0">
          {title}
          {note && <span className="block text-xs font-normal text-[var(--ink-muted)]">{note}</span>}
        </span>
        <ChevronDown size={16} aria-hidden className="shrink-0 text-[var(--ink-muted)] transition group-open:rotate-180" />
      </summary>
      <div className="pb-4 pt-2">{children}</div>
    </details>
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
