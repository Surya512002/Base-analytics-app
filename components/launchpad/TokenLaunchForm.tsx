"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { parseUnits } from "viem";
import type { WalletAppState } from "@/hooks/useWalletApp";
import { computeLaunchSalt, mergeMintAllocations, predictB20Address } from "@/lib/b20/encode";
import { uploadLaunchpadImage } from "@/lib/api/launchpad-client";
import { prepareTokenImage, revokePreviewUrl } from "@/lib/launchpad/image-upload";
import type { LaunchedToken, LaunchTokenType } from "@/lib/launchpad/types";
import {
  FIXED_LAUNCH_SUPPLY,
  type InsiderAllocation,
  type VestedAllocation,
} from "@/lib/launchpad/launch-config";
import type { LaunchPresetId } from "@/lib/launchpad/launch-presets";
import {
  computeLiquiditySeedAmounts,
  DEFAULT_SEED_LIQUIDITY_ETH,
  MIN_SEED_LIQUIDITY_ETH,
  type SeedDex,
} from "@/lib/launchpad/seed-liquidity";
import { grindVanityAddress } from "@/lib/launchpad/vanity-salt";
import { OPENLAUNCH_LOCKER_BASE, type BaseStock } from "@/lib/stocks/base-stocks";
import { BASE_VERIFIED_STOCKS } from "@/lib/stocks/base-verified";
import {
  DEFAULT_STARTING_PRICE_USD,
  DEFAULT_LOCK_DURATION_DAYS,
  DEFAULT_ANTI_SNIPE_BLOCKS,
  type LaunchVenueId,
  saveLaunchDraft,
  loadLaunchDraft,
  clearLaunchDraft,
} from "@/lib/launchpad/launch-configs";

// Sub-components
import LaunchHeader from "@/components/launchpad/LaunchHeader";
import { FirstBuyPicker, LaunchLivePreview, SignChecklist, StartingCapPicker } from "@/components/launchpad/LaunchExtras";
import { START_CAP_PRESETS } from "@/lib/launchpad/first-buy";
import { feeBreakdownForTier } from "@/lib/launchpad/fee-split";
import LaunchBoard, { LaunchStatsStrip } from "@/components/launchpad/LaunchBoard";
import LaunchTypeSelector from "@/components/launchpad/LaunchTypeSelector";
import QuoteAssetPicker from "@/components/launchpad/QuoteAssetPicker";
import IdentityStep from "@/components/launchpad/IdentityStep";
import DistributionStep from "@/components/launchpad/DistributionStep";
import LiquidityStep from "@/components/launchpad/LiquidityStep";
import ReviewStep from "@/components/launchpad/ReviewStep";
import LaunchSummaryPanel from "@/components/launchpad/LaunchSummaryPanel";
import LaunchSuccessPanel from "@/components/launchpad/LaunchSuccessPanel";
import WhatYouGetSection from "@/components/launchpad/WhatYouGetSection";
import { useCompliance } from "@/hooks/useCompliance";

const STEPS = [
  { id: 1, title: "Type", subtitle: "Select asset model" },
  { id: 2, title: "Identity", subtitle: "Name, symbol & logo" },
  { id: 3, title: "Distribution", subtitle: "Token allocations" },
  { id: 4, title: "Liquidity", subtitle: "Pool & protection" },
  { id: 5, title: "Review", subtitle: "Verify & launch" },
];

export default function TokenLaunchForm({
  app,
  onLaunched,
  onTrade,
  onExplore,
}: {
  app: WalletAppState;
  onLaunched?: () => void;
  onTrade?: (token: LaunchedToken) => void;
  onExplore?: () => void;
}) {
  const { wallet, launchLoading, b20Activated, handleLaunchB20, showToast, setShowModal } = app;
  const isConnected = !!wallet?.address;
  const compliance = useCompliance();

  // Form State
  const [currentStep, setCurrentStep] = useState(1);
  const [launchType, setLaunchType] = useState<LaunchTokenType>("b20");
  const [selectedStock, setSelectedStock] = useState<BaseStock>(BASE_VERIFIED_STOCKS[0]); // NVDAc (first on Base's official list)
  const [stockPrices, setStockPrices] = useState<Record<string, number>>({});
  const [nonImpersonationConfirmed, setNonImpersonationConfirmed] = useState(false);

  // Identity
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [description, setDescription] = useState("");
  const [website, setWebsite] = useState("");
  const [twitter, setTwitter] = useState("");
  const [telegram, setTelegram] = useState("");
  const discord = "";
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageBlob, setImageBlob] = useState<Blob | null>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | undefined>();

  // Distribution
  const [creatorPct, setCreatorPct] = useState(10);
  const [insiders, setInsiders] = useState<InsiderAllocation[]>([]);
  const [vested, setVested] = useState<VestedAllocation[]>([]);
  const [activePreset, setActivePreset] = useState<LaunchPresetId | null>("creator");

  // Liquidity & Protection
  const [autoSeedLiquidity, setAutoSeedLiquidity] = useState(true);
  const [seedDex, setSeedDex] = useState<LaunchVenueId>("aerodrome");
  const [seedLiquidityEth, setSeedLiquidityEth] = useState(DEFAULT_SEED_LIQUIDITY_ETH);
  const [liquidityLocked, setLiquidityLocked] = useState(true);
  const [lockDurationDays, setLockDurationDays] = useState(DEFAULT_LOCK_DURATION_DAYS);
  const [antiSnipeBlocks, setAntiSnipeBlocks] = useState(DEFAULT_ANTI_SNIPE_BLOCKS);
  const [metadataEditable, setMetadataEditable] = useState(false);
  // Opening price: today's default or a higher starting market cap (see START_CAP_PRESETS).
  const [startPriceUsd, setStartPriceUsd] = useState<string>(DEFAULT_STARTING_PRICE_USD);
  // Suggested first buy (ETH), offered as a separate step after the launch confirms. "" = none.
  const [firstBuyEth, setFirstBuyEth] = useState<string>("0.01");

  // Background Vanity & ETH data
  const [vanitySalt, setVanitySalt] = useState<`0x${string}` | null>(null);
  const [vanityAddress, setVanityAddress] = useState<string | null>(null);
  const [vanityAttempts, setVanityAttempts] = useState(0);
  const [grinding, setGrinding] = useState(false);
  const [ethUsd, setEthUsd] = useState(0);

  // Success & Error States
  const [launchedToken, setLaunchedToken] = useState<LaunchedToken | null>(null);
  const [launchStepStatus, setLaunchStepStatus] = useState<string>("");
  const [launchError, setLaunchError] = useState<{
    step: "deploy" | "attribution" | "general";
    message: string;
  } | null>(null);

  // Restore draft on mount
  useEffect(() => {
    const draft = loadLaunchDraft();
    if (draft) {
      if (draft.step) setCurrentStep(draft.step);
      if (draft.launchType) setLaunchType(draft.launchType);
      if (draft.name) setName(draft.name);
      if (draft.symbol) setSymbol(draft.symbol);
      if (draft.description) setDescription(draft.description);
      if (draft.website) setWebsite(draft.website);
      if (draft.twitter) setTwitter(draft.twitter);
      if (draft.telegram) setTelegram(draft.telegram);
      if (draft.creatorPct !== undefined) setCreatorPct(draft.creatorPct);
      if (draft.insiders) setInsiders(draft.insiders);
      if (draft.vested) setVested(draft.vested);
      if (draft.autoSeedLiquidity !== undefined) setAutoSeedLiquidity(draft.autoSeedLiquidity);
      if (draft.seedLiquidityEth) setSeedLiquidityEth(draft.seedLiquidityEth);
      if (draft.seedDex) setSeedDex(draft.seedDex);
      if (draft.liquidityLocked !== undefined) setLiquidityLocked(draft.liquidityLocked);
      if (draft.lockDurationDays) setLockDurationDays(draft.lockDurationDays);
      if (draft.antiSnipeBlocks !== undefined) setAntiSnipeBlocks(draft.antiSnipeBlocks);
      if (draft.metadataEditable !== undefined) setMetadataEditable(draft.metadataEditable);
      // Only restore a starting price that is one of the offered presets.
      if (draft.startPriceUsd && START_CAP_PRESETS.some((p) => p.priceUsd === draft.startPriceUsd)) {
        setStartPriceUsd(draft.startPriceUsd);
      }
      if (draft.selectedStockSymbol) {
        // Saved drafts may name a stock that is not on Base's official list; ignore those.
        const found = BASE_VERIFIED_STOCKS.find((s) => s.symbol === draft.selectedStockSymbol);
        if (found) setSelectedStock(found);
      }
    }
  }, []);

  // Save draft whenever state changes
  useEffect(() => {
    saveLaunchDraft({
      step: currentStep,
      launchType,
      selectedStockSymbol: selectedStock.symbol,
      name,
      symbol,
      description,
      website,
      twitter,
      telegram,
      discord,
      creatorPct,
      insiders,
      vested,
      autoSeedLiquidity,
      seedLiquidityEth,
      seedDex,
      liquidityLocked,
      lockDurationDays,
      antiSnipeBlocks,
      metadataEditable,
      startPriceUsd,
    });
  }, [
    currentStep,
    launchType,
    selectedStock.symbol,
    name,
    symbol,
    description,
    website,
    twitter,
    telegram,
    discord,
    creatorPct,
    insiders,
    vested,
    autoSeedLiquidity,
    seedLiquidityEth,
    seedDex,
    liquidityLocked,
    lockDurationDays,
    antiSnipeBlocks,
    metadataEditable,
    startPriceUsd,
  ]);

  const handleClearDraft = () => {
    clearLaunchDraft();
    setName("");
    setSymbol("");
    setDescription("");
    setWebsite("");
    setTwitter("");
    setTelegram("");
    setCreatorPct(10);
    setInsiders([]);
    setVested([]);
    setImagePreview(null);
    setImageBlob(null);
    setCurrentStep(1);
    showToast("Launch form draft cleared", "");
  };

  // Fetch ETH price
  useEffect(() => {
    void fetch("/api/launchpad/eth-price")
      .then((r) => r.json())
      .then((d: { ethUsd?: number }) => setEthUsd(d.ethUsd ?? 0))
      .catch(() => {});
  }, []);

  // Fetch stock prices
  useEffect(() => {
    void fetch("/api/stocks")
      .then((r) => r.json())
      .then((d: { stocks?: Array<{ symbol: string; nav: number | null }>; data?: Array<{ symbol: string; nav: number | null }> }) => {
        const list = d.stocks || d.data; if (list && Array.isArray(list)) { const map: Record<string, number> = {}; list.forEach((s) => {
            // Only real DEX prices; a stock without a pool has no price.
            if (typeof s.nav === "number" && s.nav > 0) map[s.symbol] = s.nav;
          });
          setStockPrices(map);
        }
      })
      .catch(() => {});
  }, []);

  // Run Vanity Grind in background
  const runVanityGrind = useCallback(async () => {
    if (!wallet) return;
    setGrinding(true);
    try {
      const result = await grindVanityAddress(wallet.address as `0x${string}`, {
        onProgress: setVanityAttempts,
        maxAttempts: 25_000,
      });
      if (result) {
        setVanitySalt(result.salt);
        setVanityAddress(result.address);
        setVanityAttempts(result.attempts);
      } else {
        const fallback = computeLaunchSalt(
          name.trim() || "token",
          symbol.trim() || "TKN",
          wallet.address,
          String(Date.now())
        );
        setVanitySalt(fallback);
        const addr = await predictB20Address(wallet.address as `0x${string}`, fallback);
        setVanityAddress(addr);
      }
    } finally {
      setGrinding(false);
    }
  }, [wallet, name, symbol]);

  useEffect(() => {
    if (!wallet) return;
    const t = setTimeout(() => void runVanityGrind(), 400);
    return () => clearTimeout(t);
  }, [wallet, runVanityGrind]);

  // Image upload
  const onPickImage = async (file: File | null) => {
    if (!file) return;
    try {
      const prepared = await prepareTokenImage(file);
      revokePreviewUrl(imagePreview);
      setImagePreview(prepared.previewUrl);
      setImageBlob(prepared.blob);
      setImageUrl(undefined);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Invalid image format", "");
    }
  };

  const onRemoveImage = () => {
    revokePreviewUrl(imagePreview);
    setImagePreview(null);
    setImageBlob(null);
    setImageUrl(undefined);
  };

  // Allocations calculations
  const insiderTotalPct = insiders.reduce((s, i) => s + (i.pct || 0), 0);
  const vestedTotalPct = vested.reduce((s, v) => s + (v.pct || 0), 0);
  const allocatedPct = creatorPct + insiderTotalPct + vestedTotalPct;
  const poolReservePct = Math.max(0, 100 - allocatedPct);

  const effectiveQuoteSymbol = launchType === "memestock" ? selectedStock.symbol : "ETH";
  const effectiveQuoteAddress = launchType === "memestock" ? selectedStock.address : undefined;

  // Validation
  const validationError = useMemo(() => {
    if (!name.trim()) return "Token name is required";
    if (!symbol.trim()) return "Symbol ticker is required";
    if (allocatedPct > 100) return "Total allocations exceed 100%";
    if (autoSeedLiquidity && seedLiquidityEth) {
      const seedNum = parseFloat(seedLiquidityEth);
      if (!Number.isFinite(seedNum) || seedNum < parseFloat(MIN_SEED_LIQUIDITY_ETH)) {
        return `Minimum liquidity seed is ${MIN_SEED_LIQUIDITY_ETH} ETH`;
      }
    }
    return null;
  }, [name, symbol, allocatedPct, autoSeedLiquidity, seedLiquidityEth]);

  const isFormValid = !validationError;

  // Multi-step navigation validation
  const canGoNextFromStep = (step: number): boolean => {
    if (step === 1) {
      if (
        launchType === "memestock" &&
        (!compliance.status.features["stocks.launchPairs"] ||
          (compliance.isRestricted && !compliance.canEnter))
      ) {
        return false;
      }
      return true;
    }
    if (step === 2) return !!name.trim() && !!symbol.trim() && nonImpersonationConfirmed;
    if (step === 3) return allocatedPct <= 100;
    if (step === 4) return true;
    return true;
  };

  // Final Launch Action
  const handleExecuteLaunch = async () => {
    if (!wallet || !vanitySalt) return;
    if (b20Activated === false) {
      showToast("B20 is not activated on Base mainnet yet", "");
      return;
    }
    if (allocatedPct > 100) {
      showToast("Allocations cannot exceed 100% of supply", "");
      return;
    }

    // The pool's starting price is worked out from the ETH price, so seeding needs a live one.
    let liveEthUsd = ethUsd;
    if (autoSeedLiquidity && seedLiquidityEth) {
      liveEthUsd = await fetch("/api/launchpad/eth-price", { cache: "no-store" })
        .then((r) => r.json())
        .then((d: { ethUsd?: number }) => d.ethUsd ?? 0)
        .catch(() => 0);
      if (!(liveEthUsd > 0)) {
        showToast("Live ETH price is unavailable. Try again, or turn off pool seeding.", "");
        return;
      }
      setEthUsd(liveEthUsd);
    }

    setLaunchError(null);
    setLaunchStepStatus("Uploading metadata & preparing contract…");

    const supplyHuman = parseFloat(FIXED_LAUNCH_SUPPLY);
    const decimals = 18;
    const mints: { to: `0x${string}`; amount: bigint }[] = [];

    if (creatorPct > 0) {
      const amt = BigInt(Math.floor((supplyHuman * creatorPct) / 100));
      if (amt > BigInt(0)) {
        mints.push({
          to: wallet.address as `0x${string}`,
          amount: parseUnits(String(amt), decimals),
        });
      }
    }

    for (const ins of insiders) {
      const addr = ins.address.trim();
      if (!addr.startsWith("0x") || addr.length !== 42) continue;
      if (ins.pct <= 0) continue;
      const tokens = Math.floor((supplyHuman * ins.pct) / 100);
      if (tokens <= 0) continue;
      mints.push({
        to: addr as `0x${string}`,
        amount: parseUnits(String(tokens), decimals),
      });
    }

    if (autoSeedLiquidity && seedLiquidityEth) {
      const seed = computeLiquiditySeedAmounts({
        seedEth: seedLiquidityEth,
        startPriceUsd,
        ethUsd: liveEthUsd,
        decimals,
      });
      if (seed && seed.tokenWei > BigInt(0)) {
        mints.push({
          to: wallet.address as `0x${string}`,
          amount: seed.tokenWei,
        });
      }
    }

    const mergedMints = mergeMintAllocations(mints);

    let finalImageUrl = imageUrl;
    if (imageBlob && !finalImageUrl) {
      setImageUploading(true);
      try {
        finalImageUrl = (await uploadLaunchpadImage(imageBlob)) ?? undefined;
        setImageUrl(finalImageUrl);
      } catch {
        // Continue if image upload fails
      } finally {
        setImageUploading(false);
      }
    }

    const vestingSchedule = vested
      .filter((v) => v.address.trim().startsWith("0x") && v.pct > 0)
      .map((v) => ({
        address: v.address.trim(),
        pct: v.pct,
        cliffMonths: v.cliffMonths,
        vestMonths: v.vestMonths,
      }));

    try {
      setLaunchStepStatus("Confirm in your wallet…");
      const result = await handleLaunchB20({
        name: name.trim(),
        symbol: symbol.trim().toUpperCase(),
        decimals,
        supplyCap: FIXED_LAUNCH_SUPPLY,
        salt: vanitySalt,
        predictedAddress: vanityAddress ?? undefined,
        imageUrl: finalImageUrl,
        description: description.trim() || undefined,
        website: website.trim() || undefined,
        twitter: twitter.trim() || undefined,
        telegram: telegram.trim() || undefined,
        discord: discord.trim() || undefined,
        metadataEditable,
        mints: mergedMints,
        poolSeedPct: poolReservePct,
        quoteToken: effectiveQuoteSymbol,
        startPriceUsd,
        launchPreset: activePreset ?? undefined,
        vestingSchedule: vestingSchedule.length > 0 ? vestingSchedule : undefined,
        antiSnipeBlocks,
        seedLiquidityEth: autoSeedLiquidity ? seedLiquidityEth : undefined,
        autoSeedLiquidity,
        seedDex: autoSeedLiquidity ? (seedDex as SeedDex) : undefined,
        ethUsd: liveEthUsd,
        tokenType: launchType,
        quoteAsset: effectiveQuoteSymbol,
        quoteAssetAddress: effectiveQuoteAddress,
        quoteAssetSymbol: effectiveQuoteSymbol,
        liquidityLocked,
        lockerAddress: liquidityLocked ? OPENLAUNCH_LOCKER_BASE : undefined,
      });

      if (result.ok && result.address) {
        clearLaunchDraft();
        setLaunchedToken({
          address: result.address,
          name: result.name ?? name.trim(),
          symbol: result.symbol ?? symbol.trim().toUpperCase(),
          decimals,
          creator: wallet.address,
          txHash: result.txHash ?? "",
          imageUrl: result.imageUrl ?? finalImageUrl,
          description: description.trim() || undefined,
          website: website.trim() || undefined,
          twitter: twitter.trim() || undefined,
          telegram: telegram.trim() || undefined,
          discord: discord.trim() || undefined,
          createdAt: Date.now(),
          supplyCap: FIXED_LAUNCH_SUPPLY,
          launchPreset: activePreset ?? undefined,
          vestingSchedule: vestingSchedule.length > 0 ? vestingSchedule : undefined,
          antiSnipeBlocks,
          startPriceUsd,
          tokenType: launchType,
          quoteAsset: effectiveQuoteSymbol,
          quoteAssetAddress: effectiveQuoteAddress,
          quoteAssetSymbol: effectiveQuoteSymbol,
          liquidityLocked,
          lockerAddress: liquidityLocked ? OPENLAUNCH_LOCKER_BASE : undefined,
          creatorFeeBps: feeBreakdownForTier(true).creatorFeeBps,
          platformFeeBps: feeBreakdownForTier(true).platformFeeBps,
        });
        onLaunched?.();
      } else {
        setLaunchError({
          step: "deploy",
          message: "Transaction rejected or simulation failed. Please retry.",
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Deployment failed";
      const isAttribution = msg.toLowerCase().includes("attribution");
      setLaunchError({
        step: isAttribution ? "attribution" : "deploy",
        message: msg,
      });
    } finally {
      setLaunchStepStatus("");
    }
  };

  // If already launched successfully, show Success screen
  if (launchedToken) {
    return (
      <LaunchSuccessPanel
        token={launchedToken}
        onTrade={() => onTrade?.(launchedToken)}
        onExplore={() => onExplore?.()}
        onCopied={() => showToast("Contract address copied", "")}
        firstBuyEth={firstBuyEth}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Header with 3 Facts + live launch stats */}
      <LaunchHeader />
      <LaunchStatsStrip />

      {/* 2. Main 5-Step Guided Flow & Sticky Summary Grid */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Main Column: Progress Stepper + Current Step Form */}
        <div className="pulse-surface w-full min-w-0 space-y-6 p-4 sm:p-7 md:col-span-7 lg:col-span-8">
          {/* Step Progress Indicator Bar */}
          <div className="border-b border-[var(--border-subtle)] pb-4">
            <div className="flex items-center justify-between">
              {STEPS.map((s, idx) => {
                const isCurrent = currentStep === s.id;
                const isPast = currentStep > s.id;
                const isClickable = s.id < currentStep || canGoNextFromStep(s.id - 1);

                return (
                  <React.Fragment key={s.id}>
                    <button
                      type="button"
                      disabled={!isClickable}
                      onClick={() => isClickable && setCurrentStep(s.id)}
                      className={`flex items-center gap-2 group text-left cursor-pointer transition ${
                        !isClickable ? "opacity-50 cursor-not-allowed" : ""
                      }`}
                      aria-label={`Step ${s.id}: ${s.title}`}
                    >
                      <span
                        className={`w-7 h-7 rounded-xl flex items-center justify-center text-xs font-bold transition shrink-0 ${
                          isCurrent
                            ? "bg-[var(--select)] text-[var(--on-select)] shadow-xs"
                            : isPast
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25"
                              : "bg-[var(--surface-2)] text-[var(--ink-muted)] border border-[var(--border-subtle)]"
                        }`}
                      >
                        {isPast ? <Check size={13} strokeWidth={3} /> : s.id}
                      </span>
                      <div className="hidden sm:block">
                        <p
                          className={`text-xs font-bold leading-none ${
                            isCurrent ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"
                          }`}
                        >
                          {s.title}
                        </p>
                        <p className="text-[11px] text-[var(--ink-dim)] mt-0.5">{s.subtitle}</p>
                      </div>
                    </button>

                    {idx < STEPS.length - 1 && (
                      <div
                        className={`flex-1 h-0.5 mx-1 sm:mx-2 rounded-full transition min-w-[6px] ${
                          currentStep > s.id ? "bg-[var(--brand)]" : "bg-[var(--border-subtle)]"
                        }`}
                      />
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            {/* Mobile Current Step Subtitle */}
            <div className="sm:hidden mt-2 pt-2 border-t border-[var(--border-subtle)]/50 flex items-center justify-between text-xs">
              <span className="font-bold text-[var(--ink)]">
                Step {currentStep} of 5: {STEPS[currentStep - 1].title}
              </span>
              <span className="text-[11px] text-[var(--ink-muted)]">
                {STEPS[currentStep - 1].subtitle}
              </span>
            </div>
          </div>

          {/* Step Content */}
          <div className="min-h-[320px]">
            {/* Step 1: Type Selection */}
            {currentStep === 1 && (
              <div className="space-y-5 animate-meridian-fade">
                <LaunchTypeSelector value={launchType} onChange={setLaunchType} />
                {launchType === "memestock" && (
                  (!compliance.status.features["stocks.launchPairs"] ||
                  (compliance.isRestricted && !compliance.canEnter)) ? (
                    <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-200 text-xs space-y-1">
                      <strong className="block font-bold">Stock-Paired Launches Unavailable</strong>
                      <span>
                        Token launches paired against tokenized stocks are not available in your region or are disabled by administrative policy. Standard ETH-paired launches remain fully functional.
                      </span>
                    </div>
                  ) : (
                    <QuoteAssetPicker
                      selectedStock={selectedStock}
                      onSelectStock={setSelectedStock}
                      stockPrices={stockPrices}
                    />
                  )
                )}
              </div>
            )}

            {/* Step 2: Identity & Branding */}
            {currentStep === 2 && (
              <div className="animate-meridian-fade">
                <IdentityStep
                  name={name}
                  onNameChange={setName}
                  symbol={symbol}
                  onSymbolChange={setSymbol}
                  description={description}
                  onDescriptionChange={setDescription}
                  website={website}
                  onWebsiteChange={setWebsite}
                  twitter={twitter}
                  onTwitterChange={setTwitter}
                  telegram={telegram}
                  onTelegramChange={setTelegram}
                  imagePreview={imagePreview}
                  onPickImage={onPickImage}
                  onRemoveImage={onRemoveImage}
                  imageUploading={imageUploading}
                  nonImpersonationConfirmed={nonImpersonationConfirmed}
                  onNonImpersonationChange={setNonImpersonationConfirmed}
                />
              </div>
            )}

            {/* Step 3: Distribution */}
            {currentStep === 3 && (
              <div className="animate-meridian-fade">
                <DistributionStep
                  creatorPct={creatorPct}
                  onCreatorPctChange={setCreatorPct}
                  insiders={insiders}
                  onInsidersChange={setInsiders}
                  vested={vested}
                  onVestedChange={setVested}
                  activePreset={activePreset}
                  onSelectPreset={setActivePreset}
                />
              </div>
            )}

            {/* Step 4: Liquidity & Protection */}
            {currentStep === 4 && (
              <div className="animate-meridian-fade">
                <LiquidityStep
                  autoSeedLiquidity={autoSeedLiquidity}
                  onAutoSeedLiquidityChange={setAutoSeedLiquidity}
                  seedDex={seedDex}
                  onSeedDexChange={setSeedDex}
                  seedLiquidityEth={seedLiquidityEth}
                  onSeedLiquidityEthChange={setSeedLiquidityEth}
                  liquidityLocked={liquidityLocked}
                  onLiquidityLockedChange={setLiquidityLocked}
                  lockDurationDays={lockDurationDays}
                  onLockDurationDaysChange={setLockDurationDays}
                  antiSnipeBlocks={antiSnipeBlocks}
                  onAntiSnipeBlocksChange={setAntiSnipeBlocks}
                  metadataEditable={metadataEditable}
                  onMetadataEditableChange={setMetadataEditable}
                  ethUsd={ethUsd}
                  startPriceUsd={startPriceUsd}
                />
                <div className="mt-5 space-y-5">
                  <StartingCapPicker
                    startPriceUsd={startPriceUsd}
                    onChange={setStartPriceUsd}
                    ethUsd={ethUsd}
                    seedLiquidityEth={seedLiquidityEth}
                    autoSeedLiquidity={autoSeedLiquidity}
                  />
                  <FirstBuyPicker
                    value={firstBuyEth}
                    onChange={setFirstBuyEth}
                    startPriceUsd={startPriceUsd}
                    ethUsd={ethUsd}
                    seedLiquidityEth={seedLiquidityEth}
                    autoSeedLiquidity={autoSeedLiquidity}
                    seedDex={seedDex}
                  />
                </div>
              </div>
            )}

            {/* Step 5: Review & Deploy */}
            {currentStep === 5 && (
              <div className="animate-meridian-fade space-y-5">
                <LaunchLivePreview
                  name={name}
                  symbol={symbol}
                  description={description}
                  imagePreview={imagePreview}
                  startPriceUsd={startPriceUsd}
                  quoteSymbol={effectiveQuoteSymbol}
                  liquidityLocked={liquidityLocked}
                  antiSnipeBlocks={antiSnipeBlocks}
                />
                <SignChecklist
                  launchType={launchType}
                  symbol={symbol}
                  quoteSymbol={effectiveQuoteSymbol}
                  vanityAddress={vanityAddress}
                  creatorPct={creatorPct}
                  vestedTotalPct={vestedTotalPct}
                  autoSeedLiquidity={autoSeedLiquidity}
                  seedDex={seedDex}
                  seedLiquidityEth={seedLiquidityEth}
                  startPriceUsd={startPriceUsd}
                  liquidityLocked={liquidityLocked}
                  lockDurationDays={lockDurationDays}
                  antiSnipeBlocks={antiSnipeBlocks}
                  metadataEditable={metadataEditable}
                  firstBuyEth={firstBuyEth}
                />
                <ReviewStep
                  launchType={launchType}
                  selectedStock={selectedStock}
                  name={name}
                  symbol={symbol}
                  imagePreview={imagePreview}
                  creatorPct={creatorPct}
                  insiderTotalPct={insiderTotalPct}
                  vestedTotalPct={vestedTotalPct}
                  poolReservePct={poolReservePct}
                  autoSeedLiquidity={autoSeedLiquidity}
                  seedDex={seedDex}
                  seedLiquidityEth={seedLiquidityEth}
                  liquidityLocked={liquidityLocked}
                  lockDurationDays={lockDurationDays}
                  antiSnipeBlocks={antiSnipeBlocks}
                  metadataEditable={metadataEditable}
                  startPriceUsd={startPriceUsd}
                  ethUsd={ethUsd}
                  vanityAddress={vanityAddress}
                  isConnected={isConnected}
                  onRequestConnect={() => setShowModal(true)}
                  isLaunching={launchLoading}
                  launchStateText={launchStepStatus}
                  launchError={launchError}
                  onLaunch={() => void handleExecuteLaunch()}
                  onRetry={() => void handleExecuteLaunch()}
                  isFormValid={isFormValid}
                  validationError={validationError}
                />
              </div>
            )}
          </div>

          {/* Mobile Collapsible Live Preview & Launch Summary Panel (above action buttons) */}
          <div className="block md:hidden pt-3">
            <LaunchSummaryPanel
              mobileOnly
              name={name}
              symbol={symbol}
              description={description}
              imagePreview={imagePreview}
              website={website}
              twitter={twitter}
              telegram={telegram}
              quoteSymbol={effectiveQuoteSymbol}
              startPriceUsd={startPriceUsd}
              launchType={launchType}
              creatorPct={creatorPct}
              poolReservePct={poolReservePct}
              vestedTotalPct={vestedTotalPct}
              vanityAddress={vanityAddress}
              vanityAttempts={vanityAttempts}
              grinding={grinding}
              autoSeedLiquidity={autoSeedLiquidity}
              seedLiquidityEth={seedLiquidityEth}
              seedDex={seedDex}
              liquidityLocked={liquidityLocked}
              lockDurationDays={lockDurationDays}
              ethUsd={ethUsd}
              onClearDraft={handleClearDraft}
            />
          </div>

          {/* Stepper Navigation Buttons (Back & Next) */}
          <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              disabled={currentStep === 1 || launchLoading}
              onClick={() => setCurrentStep((p) => Math.max(1, p - 1))}
              className="py-2.5 px-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] text-xs font-bold text-[var(--ink)] hover:text-[var(--brand-text)] hover:border-[var(--brand)] transition flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer min-h-[44px]"
            >
              <ArrowLeft size={14} /> Back
            </button>

            {currentStep < 5 && (
              <button
                type="button"
                disabled={!canGoNextFromStep(currentStep)}
                onClick={() => setCurrentStep((p) => Math.min(5, p + 1))}
                className="py-2.5 px-5 rounded-xl bg-[var(--brand)] text-white hover:opacity-90 text-xs font-bold shadow-sm transition flex items-center gap-1.5 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer min-h-[44px]"
              >
                Next <ArrowRight size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Right Column: Desktop Sticky Live Preview, Pricing & Summary */}
        <div className="hidden md:block md:col-span-5 lg:col-span-4">
          <LaunchSummaryPanel
            desktopOnly
            name={name}
            symbol={symbol}
            description={description}
            imagePreview={imagePreview}
            website={website}
            twitter={twitter}
            telegram={telegram}
            quoteSymbol={effectiveQuoteSymbol}
            startPriceUsd={startPriceUsd}
            launchType={launchType}
            creatorPct={creatorPct}
            poolReservePct={poolReservePct}
            vestedTotalPct={vestedTotalPct}
            vanityAddress={vanityAddress}
            vanityAttempts={vanityAttempts}
            grinding={grinding}
            autoSeedLiquidity={autoSeedLiquidity}
            seedLiquidityEth={seedLiquidityEth}
            seedDex={seedDex}
            liquidityLocked={liquidityLocked}
            lockDurationDays={lockDurationDays}
            ethUsd={ethUsd}
            onClearDraft={handleClearDraft}
          />
        </div>
      </div>

      {/* 3. Launch board: trending today / just launched (app launches) */}
      <LaunchBoard />

      {/* 4. Collapsible "What you get" section at the bottom */}
      <WhatYouGetSection />
    </div>
  );
}
