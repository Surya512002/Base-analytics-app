"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import PriceAlertWatcher from "@/components/alerts/PriceAlertWatcher";
import AppHeader from "@/components/wallet/AppHeader";
import ConnectWalletModal from "@/components/wallet/ConnectWalletModal";
import OnboardingTour from "@/components/wallet/OnboardingTour";
import AppFooterNav from "@/components/wallet/AppFooterNav";
import SimpleStart from "@/components/home/SimpleStart";
import ToastNotification from "@/components/wallet/ToastNotification";
import SignInOverlay from "@/components/wallet/SignInOverlay";
import AppShell from "@/components/shell/AppShell";
import BaseAppPinBanner from "@/components/shell/BaseAppPinBanner";
import { useWalletApp, type AppTab } from "@/hooks/useWalletApp";
import type { LaunchpadShellBridge } from "@/components/launchpad/LaunchpadTab";
import { resolveTabFromUrl, syncTabUrl } from "@/lib/utils/app-url";
import { captureGuestResumeFromUrl, saveGuestResume } from "@/lib/utils/guest-resume";
import { hrefForAppTab } from "@/lib/utils/wallet-persist";
import { useUniqueUsers } from "@/hooks/useUniqueUsers";

const TradeTab = dynamic(
  () => import("@/components/trade/TradeTab"),
  { loading: () => <TabSkeleton /> }
);
const SwapTab = dynamic(
  () => import("@/components/swap/SwapTab"),
  { loading: () => <TabSkeleton /> }
);
const LaunchpadTab = dynamic(
  () => import("@/components/launchpad/LaunchpadTab"),
  { loading: () => <TabSkeleton /> }
);
const BaseVoucherTab = dynamic(
  () => import("@/components/wallet/tabs/BaseVoucherTab"),
  { loading: () => <TabSkeleton /> }
);
const VoucherGuestView = dynamic(
  () => import("@/components/voucher/VoucherGuestView"),
  { loading: () => <TabSkeleton /> }
);
const DropsTab = dynamic(
  () => import("@/components/drops/DropsTab"),
  { loading: () => <TabSkeleton /> }
);
const LendingHub = dynamic(
  () => import("@/components/lending/LendingHub"),
  { loading: () => <TabSkeleton /> }
);

function TabSkeleton() {
  return (
    <div className="min-h-[100dvh] space-y-4 animate-meridian-fade" role="status" aria-label="Loading">
      <div className="h-32 skeleton-shimmer rounded-2xl border border-[var(--border-subtle)]" />
      <div className="grid grid-cols-2 gap-3">
        <div className="h-24 skeleton-shimmer rounded-xl border border-[var(--border-subtle)]" />
        <div className="h-24 skeleton-shimmer rounded-xl border border-[var(--border-subtle)]" />
      </div>
      <div className="h-48 skeleton-shimmer rounded-2xl border border-[var(--border-subtle)]" />
    </div>
  );
}

/** Menu links to "/" and "/?tab=…" change only the address when "/" is already open. */
function RootTabFromUrl({ onTab }: { onTab: (tab: AppTab) => void }) {
  const query = useSearchParams()?.toString() ?? "";
  const seen = useRef(query);
  useEffect(() => {
    if (seen.current === query) return;
    seen.current = query;
    onTab(resolveTabFromUrl(`?${query}`) ?? "launchpad");
  }, [query, onTab]);
  return null;
}

export type HomeAppProps = {
  initialToken?: string | null;
  forceTab?: AppTab;
  initialLaunchView?: "explore" | "create" | "trade";
};

export default function HomeApp({ initialToken, forceTab, initialLaunchView }: HomeAppProps) {
  const router = useRouter();
  const app = useWalletApp();
  useUniqueUsers(app.wallet?.address);
  const {
    wallet,
    walletCore: _walletCore,
    ready,
    loading,
    scanProgress,
    walletRefreshing,
    analyticsSyncing: _analyticsSyncing,
    showModal,
    setShowModal,
    handleConnect,
    tab,
    setTab,
    toast,
    setToast,
    sponsored: _sponsored,
    handleDisconnect,
    walletScanComplete,
    sessionBootstrapped,
    siweAuthenticated,
    siweSessionChecked,
    siweSigningIn,
    siweSignIn,
  } = app;

  const handleSiweSignIn = useCallback(async () => {
    const result = await siweSignIn();
    if (result.ok) {
      setToast({ msg: "Signed in — creator profile & revenue tools unlocked", hash: "" });
    } else if (result.error && !/cancel/i.test(result.error)) {
      setToast({ msg: result.error, hash: "" });
    }
  }, [siweSignIn, setToast]);

  const [siweSkipped, setSiweSkipped] = useState(false);
  const [launchBridge, setLaunchBridge] = useState<LaunchpadShellBridge | null>(null);
  const guest = sessionBootstrapped ? !wallet : false;
  const activeTab = forceTab ?? tab;

  useEffect(() => {
    setSiweSkipped(false);
  }, [wallet?.address]);

  // Arriving from another page (e.g. Swap → "/?tab=basehub"), the address updates just after this
  // screen mounts, so read it once more or the previous page's screen stays up. A plain "/" is home.
  useEffect(() => {
    if (forceTab || !ready) return;
    const timer = setTimeout(() => setTab(resolveTabFromUrl() ?? "launchpad"), 0);
    return () => clearTimeout(timer);
  }, [forceTab, ready, setTab]);

  const openConnect = useCallback(() => {
    saveGuestResume(captureGuestResumeFromUrl());
    setShowModal(true);
  }, [setShowModal]);

  const handleTabChange = useCallback(
    (
      next: AppTab,
      opts?: { token?: string | null; buy?: string | null; sell?: string | null; amount?: string | number | null }
    ) => {
      if (guest && next !== "launchpad" && next !== "trade" && next !== "swap" && next !== "lend" && next !== "drops" && next !== "basehub") {
        openConnect();
        return;
      }
      // "launchpad" is the home screen, which lives at "/" and not on /explore or /launch.
      if (forceTab && (next !== forceTab || next === "launchpad")) {
        router.push(hrefForAppTab(next, opts));
        return;
      }
      setTab(next);
      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "instant" });
      }
      if (opts?.buy || opts?.token || opts?.sell || opts?.amount) {
        syncTabUrl(next, opts);
      } else {
        syncTabUrl(next);
      }
    },
    [guest, openConnect, setTab, forceTab, router]
  );


  const handleShellBridge = useCallback((bridge: LaunchpadShellBridge) => {
    setLaunchBridge(bridge);
  }, []);

  // Until the saved session is read, the server HTML (header, nav, home or a skeleton) stays up.
  // Screens that depend on the wallet mount only after that.
  const booted = ready && sessionBootstrapped;

  return (
    <main className={`main-app-shell flex min-h-screen min-h-[100dvh] w-full min-w-0 flex-col text-[var(--foreground)] font-sans relative${booted ? "" : " app-booting"}`}>
      {!forceTab && ready && (
        <Suspense fallback={null}>
          <RootTabFromUrl onTab={setTab} />
        </Suspense>
      )}
      <PriceAlertWatcher wallet={wallet?.address ?? null} onAlert={(msg) => setToast({ msg, hash: "" })} />

      {toast && (
        <ToastNotification
          msg={toast.msg}
          hash={toast.hash}
          onClose={() => setToast(null)}
        />
      )}

      <AppShell
        tab={activeTab}
        onTabChange={handleTabChange}
        guest={guest}
        onConnect={openConnect}
        onOpenToken={(t) => launchBridge?.openToken(t)}
        tokens={launchBridge?.tokens ?? []}
        walletAddress={wallet?.address}
        header={
          <AppHeader
            tab={activeTab}
            walletAddress={wallet?.address}
            walletRefreshing={walletRefreshing}
            scanProgress={scanProgress}
            onDisconnect={handleDisconnect}
            guest={guest}
            onConnect={openConnect}
            siweAuthenticated={siweAuthenticated}
            siweSigningIn={siweSigningIn}
            onSiweSignIn={() => void handleSiweSignIn()}
          />
        }
      >
        <SignInOverlay
          visible={
            !guest &&
            !!wallet?.address &&
            siweSessionChecked &&
            !siweAuthenticated &&
            !siweSkipped
          }
          signingIn={siweSigningIn}
          onSignIn={() => void handleSiweSignIn()}
          onSkip={() => setSiweSkipped(true)}
        />

        <BaseAppPinBanner
          walletAddress={wallet?.address}
          onToast={(msg) => setToast({ msg, hash: "" })}
        />

        {!guest && (
          <>
            <OnboardingTour onNavigate={handleTabChange} ready={walletScanComplete} />
          </>
        )}

        <div className="tab-content-enter w-full min-w-0">
          {activeTab === "launchpad" && !forceTab && <SimpleStart app={app} guest={guest} onRequestConnect={openConnect} />}
          {!booted ? (
            forceTab && <TabSkeleton />
          ) : (
            <>
              {activeTab === "trade" && (
                <TradeTab app={app} guestMode={guest} onRequestConnect={openConnect} />
              )}
              {activeTab === "launchpad" && forceTab && (
                <LaunchpadTab
                  app={app}
                  guestMode={guest}
                  onRequestConnect={openConnect}
                  onShellBridge={handleShellBridge}
                  onNavigate={handleTabChange}
                  initialView={initialLaunchView}
                  isActive
                />
              )}
              {activeTab === "swap" && (
                <SwapTab
                  app={app}
                  guestMode={guest}
                  onRequestConnect={openConnect}
                  initialToken={initialToken}
                />
              )}
              {activeTab === "lend" && (
                <LendingHub
                  app={app}
                  guestMode={guest}
                  onRequestConnect={openConnect}
                />
              )}
              {activeTab === "basehub" && (guest ? <VoucherGuestView onConnect={openConnect} /> : <BaseVoucherTab app={app} />)}
              {activeTab === "drops" && <DropsTab app={app} guestMode={guest} onRequestConnect={openConnect} />}
            </>
          )}
        </div>

        <AppFooterNav />
      </AppShell>

      <ConnectWalletModal
        open={showModal}
        loading={loading}
        onClose={() => setShowModal(false)}
        onConnect={handleConnect}
      />
    </main>
  );
}
