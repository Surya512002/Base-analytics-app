"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import type { WalletAppState } from "@/hooks/useWalletApp";
import { BASE_STOCKS, ALL_BASE_STOCKS } from "@/lib/stocks/base-stocks";
import { isNewStock } from "@/lib/stocks/tokenized-stocks-registry";
import { BASE_LENDING_MARKETS } from "@/lib/lending/markets";
import IdleUsdc from "@/components/stocks/IdleUsdc";
import { AAVE_USDC_POSITION_ID, readAaveUsdcPositionRows } from "@/lib/lending/idle-usdc";
import type { PublicClient } from "viem";
import type { LendingMarket } from "@/lib/lending/types";
import {
  getUnifiedStockLendingComparison,
  type StockLendingComparison,
  type StockLendingOption,
} from "@/lib/lending/unified-comparison";
import { deriveStockMarketOptions } from "@/lib/lending/market-classifier";
import { getBaselineVerifiedMarkets } from "@/lib/lending/discovery/baseline";
import PageHero from "@/components/ui/PageHero";
import FoldBox from "@/components/ui/FoldBox";
import { ArrowLeftRight, HandCoins, Layers, PiggyBank, ShieldCheck } from "lucide-react";
import ProfileBox, { PILL, PILL_MAIN } from "@/components/profile/ProfileBox";
import EarnPools from "@/components/earn/EarnPools";
import LendingViewTabs, { type LendingViewTab } from "./LendingViewTabs";
import StockMarketsExplorer from "@/components/lending/StockMarketsExplorer";
import SmartVaultDrawer, { type SmartVaultTarget } from "@/components/lending/SmartVaultDrawer";
import SmartDepositSpotlight from "@/components/earn/SmartDepositSpotlight";
import { resolvePairVault } from "@/lib/lending/zap/pair-route";
import PositionsPanel from "./PositionsPanel";
import {
  fetchAllUserPositions,
  readBeefyPositions,
  readAavePositions,
  readAerodromeGaugePositions,
  type UserProtocolPosition,
} from "@/lib/lending/user-positions";
import { getEip1193Provider } from "@/app/connection";
import { ensureBaseNetwork } from "@/lib/utils/wallet-connection";
import type { AssetMarketRow, ProtocolRateInfo } from "@/lib/lending/asset-row";
import GaugesTable, { type GaugeRowData } from "./GaugesTable";
import AssetDetailView from "./AssetDetailView";
import ProtocolCompareHub from "./ProtocolCompareHub";
import YieldFinder from "./YieldFinder";
import ActionDrawer, { type DrawerActionTab } from "./ActionDrawer";
import LendingActionModal from "./LendingActionModal";
import { createBatchedBaseReadClient } from "@/lib/utils/base-rpc";
import { getStockQuotes, type StockQuote } from "@/lib/stocks/stock-prices";
import StockPortfolio from "@/components/stocks/StockPortfolio";
import InviteEarnCard from "@/components/stocks/InviteEarnCard";
import AccountOrders from "@/components/swap/orders/AccountOrders";
import AccountSettings from "@/components/shell/AccountSettings";
import AutomationStrip from "@/components/stocks/AutomationStrip";
import { isLimitOrdersFeatureEnabled } from "@/src/lib/limitOrders/featureFlag";
import { useSearchParams } from "next/navigation";


interface LendingHubProps {
  app: WalletAppState;
  guestMode?: boolean;
  onRequestConnect?: () => void;
  initialStock?: string;
}

const LINKABLE_VIEWS = ["vaults", "finder", "compare", "stocks", "portfolio", "orders", "markets"] as const;

type EarnFold = "idle" | "stocks" | "vaults" | "compare" | "positions";
/** The Earn box a tab (or a ?view= link) belongs to; the default list view opens nothing. */
function foldForTab(tab: LendingViewTab, linkedStock: boolean): EarnFold | null {
  if (tab === "stocks" || linkedStock) return "stocks";
  if (tab === "vaults") return "vaults";
  if (tab === "compare" || tab === "finder") return "compare";
  return null;
}

export default function LendingHub({
  app,
  guestMode: _guestMode = false,
  onRequestConnect,
  initialStock,
}: LendingHubProps) {
  const { wallet, connType, showToast } = app;
  const userAddress = wallet?.address ?? null;
  const isConnected = !!userAddress;

  // Level & Navigation state. The router's own search params are read, not window.location, which
  // still holds the previous address while a link from another page is opening this one.
  const viewParam = useSearchParams()?.get("view");
  // /lend?stock=NVDAc (the Earn link in a stock's details) opens that stock's comparison.
  const stockParam = useSearchParams()?.get("stock");
  const linkedStock = initialStock ?? stockParam ?? null;
  const [activeTab, setActiveTab] = useState<LendingViewTab>(
    () => LINKABLE_VIEWS.find((v) => v === viewParam) ?? (linkedStock ? "stocks" : "markets")
  );
  const [selectedStockSymbol, setSelectedStockSymbol] = useState<string | null>(linkedStock);
  // Which Earn box is open. Pools stay in view; everything else waits in a fold until asked for.
  const [openFold, setOpenFold] = useState<EarnFold | null>(() => foldForTab(activeTab, Boolean(linkedStock)));
  useEffect(() => {
    const f = foldForTab(activeTab, false);
    if (f) setOpenFold(f);
  }, [activeTab]);
  const toggleFold = (f: EarnFold) => {
    setOpenFold((cur) => (cur === f ? null : f));
    if (f === "stocks" && activeTab !== "stocks") setActiveTab("markets");
    if (f === "vaults") setActiveTab("vaults");
    if (f === "compare" && activeTab !== "finder") setActiveTab("compare");
    setSelectedStockSymbol(null);
  };

  // A menu link such as "My Stocks" can arrive while this page is already open.
  const lastViewParam = useRef(viewParam);
  useEffect(() => {
    const changed = lastViewParam.current !== viewParam;
    lastViewParam.current = viewParam;
    const onAccount = viewParam === "portfolio" || viewParam === "orders";
    if (!changed && !onAccount) return;
    const view = LINKABLE_VIEWS.find((v) => v === viewParam) ?? "markets";
    setActiveTab(view);
    setSelectedStockSymbol(null);
    if (!onAccount) return;
    // "instant" because the page-wide smooth scrolling gets cancelled while the page is still filling in.
    const t = setTimeout(() => document.getElementById("lending-view-tabs")?.scrollIntoView({ block: "start", behavior: "instant" }), 600);
    return () => clearTimeout(t);
  }, [viewParam]);

  // Level 2 data
  const [comparison, setComparison] = useState<StockLendingComparison | null>(null);
  const [isLoadingComparison, setIsLoadingComparison] = useState(false);

  // Level 3 Action Drawer state (stock lending options)
  const [drawerOption, setDrawerOption] = useState<StockLendingOption | null>(null);
  const [smartTarget, setSmartTarget] = useState<SmartVaultTarget | null>(null);
  const [drawerInitialTab, setDrawerInitialTab] = useState<DrawerActionTab>("supply");

  // Fallback modal for non-stock markets or gauge deposit/withdraw
  const [selectedMarketModal, setSelectedMarketModal] = useState<LendingMarket | null>(null);
  const [marketModalAction, setMarketModalAction] = useState<
    "supply" | "withdraw" | "borrow" | "repay" | "stake" | "unstake"
  >("supply");

  // Real-time freshness & polling
  const [lastUpdated, setLastUpdated] = useState<number>(() => Date.now());
  const [secondsAgo, setSecondsAgo] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Wallet balances cache for tokenized stocks
  const [walletBalances, setWalletBalances] = useState<Record<string, number>>({});
  const [isLoadingBalances, setIsLoadingBalances] = useState(false);


  // Discovered markets state from /api/markets, seeded with verified onchain baseline
  const [discoveredMarkets, setDiscoveredMarkets] = useState<import("@/lib/lending/discovery/types").NormalizedMarket[]>(() => getBaselineVerifiedMarkets());
  // The list starts as built-in figures; true once the live ones have replaced them.
  const [hasLiveMarkets, setHasLiveMarkets] = useState(false);
  const [protocolErrors, setProtocolErrors] = useState<Record<string, string>>({});
  const [isLoadingDiscovered, setIsLoadingDiscovered] = useState(false);
  const [showAllStocks, setShowAllStocks] = useState(false);
  // Real prices and 24h change from each stock's Base pool (shared, cached helper).
  const [stockQuotes, setStockQuotes] = useState<Map<string, StockQuote>>(new Map());
  useEffect(() => {
    let alive = true;
    const list = showAllStocks ? ALL_BASE_STOCKS : BASE_STOCKS;
    void getStockQuotes(list.map((s) => s.address)).then((q) => {
      if (alive) setStockQuotes(q);
    });
    return () => {
      alive = false;
    };
  }, [showAllStocks]);

  const fetchDiscoveredMarkets = useCallback(async (refresh = false, silent = false) => {
    if (!silent) setIsLoadingDiscovered(true);
    try {
      const res = await fetch(`/api/markets?chainId=8453${refresh ? "&refresh=true" : ""}`);
      if (res.ok) {
        const data = await res.json();
        if (data.ok && Array.isArray(data.markets) && data.markets.length > 0) {
          setDiscoveredMarkets(data.markets);
          setHasLiveMarkets(true);
          if (data.protocolStatus && typeof data.protocolStatus === "object") {
            const errs: Record<string, string> = {};
            for (const [k, v] of Object.entries(data.protocolStatus as Record<string, { status?: string; error?: string }>)) {
              if (v?.status === "error") {
                errs[k] = v.error || "Error";
              }
            }
            setProtocolErrors(errs);
          }
          setLastUpdated(Date.now());
          setSecondsAgo(0);
        }
      }
    } catch (e) {
      console.warn("Discovered markets fetch error:", e);
    } finally {
      if (!silent) setIsLoadingDiscovered(false);
    }
  }, []);

  useEffect(() => {
    void fetchDiscoveredMarkets(false, false);
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      void fetchDiscoveredMarkets(false, true);
    }, 20_000);
    return () => clearInterval(interval);
  }, [fetchDiscoveredMarkets]);

  // Seconds ago timer tick
  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [lastUpdated]);

  // Load comparison data when selectedStockSymbol changes or on refresh
  const loadComparison = useCallback(async (symbol: string, force = false) => {
    setIsLoadingComparison(true);
    try {
      const data = await getUnifiedStockLendingComparison(symbol, undefined, force, discoveredMarkets);
      setComparison(data);
      setLastUpdated(Date.now());
      setSecondsAgo(0);
    } catch (err) {
      console.error("Failed to load comparison for stock:", symbol, err);
    } finally {
      setIsLoadingComparison(false);
    }
  }, [discoveredMarkets]);

  useEffect(() => {
    if (selectedStockSymbol) {
      loadComparison(selectedStockSymbol);
    } else {
      setComparison(null);
    }
  }, [selectedStockSymbol, loadComparison]);

  // Periodic background refresh for active comparison (every 20s)
  useEffect(() => {
    const interval = setInterval(() => {
      if (selectedStockSymbol) {
        loadComparison(selectedStockSymbol, true);
      } else {
        setLastUpdated(Date.now());
      }
    }, 20_000);
    return () => clearInterval(interval);
  }, [selectedStockSymbol, loadComparison]);

  // Fetch on-chain balances for prominent stocks if wallet connected
  useEffect(() => {
    if (!userAddress) {
      setWalletBalances({});
      return;
    }
    let alive = true;
    setIsLoadingBalances(true);

    async function fetchBalances() {
      try {
        const pub = createBatchedBaseReadClient();
        const user = userAddress as `0x${string}`;

        // Canonical stocks to query balances
        const topStocks = BASE_STOCKS;
        const calls = topStocks.map((stk) =>
          pub
            .readContract({
              address: stk.address,
              abi: [
                {
                  name: "balanceOf",
                  type: "function",
                  stateMutability: "view",
                  inputs: [{ name: "account", type: "address" }],
                  outputs: [{ name: "", type: "uint256" }],
                },
              ],
              functionName: "balanceOf",
              args: [user],
            })
            .catch(() => BigInt(0))
        );

        const results = await Promise.all(calls);
        if (!alive) return;

        const mapping: Record<string, number> = {};
        topStocks.forEach((stk, idx) => {
          const raw = results[idx] ?? BigInt(0);
          const bal = Number(raw) / 10 ** stk.decimals;
          mapping[stk.symbol] = bal;
        });

        setWalletBalances(mapping);
      } catch (err) {
        console.error("Error fetching stock balances:", err);
      } finally {
        if (alive) setIsLoadingBalances(false);
      }
    }

    fetchBalances();
    return () => {
      alive = false;
    };
  }, [userAddress]);

  // 1. Markets Overview (Level 1) Rows Generation - Derived dynamically from unified discovery
  const stockRows: AssetMarketRow[] = useMemo(() => {
    const stockList = showAllStocks ? ALL_BASE_STOCKS : BASE_STOCKS;
    return stockList.map((stk) => {
      const summary = deriveStockMarketOptions(stk, discoveredMarkets);

      const bestSupplyApy = summary.bestOverallYieldOption?.supplyApy ?? 0;
      const bestSupplyProtocol =
        summary.bestOverallYieldOption?.protocolLabel ??
        (summary.hasLendingMarket ? "Collateral only" : "None");
      const supplyKindChip = summary.bestOverallYieldOption?.kindChip;
      const bestLendApy = summary.bestLendOption?.supplyApy ?? 0;
      const bestLendProtocol = summary.bestLendOption?.protocolLabel ?? "";
      const bestLendRewards = summary.bestLendOption?.rawMarket.rewardsOnly;

      const bestBorrowApr = summary.bestBorrowOption?.borrowApr ?? null;
      const bestBorrowProtocol = summary.bestBorrowOption?.protocolLabel ?? null;
      const borrowKindChip = summary.bestBorrowOption ? "Borrow" : undefined;

      const totalLiquidityUsd = summary.totalLiquidityUsd;
      const listedProtocols =
        summary.listedProtocols.length > 0 ? summary.listedProtocols : ["No Pool"];

      const protocolRates: Record<string, ProtocolRateInfo> = {};
      for (const opt of summary.options) {
        if (!protocolRates[opt.protocol]) {
          protocolRates[opt.protocol] = {
            supplyApy: opt.supplyApy,
            borrowApr: opt.borrowApr,
            liquidityUsd: opt.liquidityUsd > 0 ? opt.liquidityUsd : opt.tvlUsd,
            protocolLabel: opt.protocolLabel,
            hasMarket: true,
            borrowLabel: opt.role === "borrow" ? "Stock Collateral" : opt.roleLabel,
            typeLabel: opt.kindChip,
          };
        } else {
          if (opt.supplyApy > protocolRates[opt.protocol].supplyApy) {
            protocolRates[opt.protocol].supplyApy = opt.supplyApy;
          }
          if (
            opt.borrowApr !== null &&
            (protocolRates[opt.protocol].borrowApr === null ||
              opt.borrowApr < (protocolRates[opt.protocol].borrowApr ?? 999))
          ) {
            protocolRates[opt.protocol].borrowApr = opt.borrowApr;
          }
          protocolRates[opt.protocol].liquidityUsd +=
            opt.liquidityUsd > 0 ? opt.liquidityUsd : opt.tvlUsd;
        }
      }

      // Check if newly listed (within last 7 days)
      const isNew = stk.addedAt ? isNewStock(stk.addedAt) : false;

      const riskFlags = Array.from(
        new Set(summary.options.flatMap((o) => o.rawMarket.riskFlags))
      );
      const oracleVerified =
        summary.options.length > 0 ? !riskFlags.includes("UNKNOWN_ORACLE") : false;

      const quote = stockQuotes.get(stk.address.toLowerCase());
      const priceUsd = quote?.price ?? null;

      const bal = walletBalances[stk.symbol] ?? null;
      const balUsd = bal !== null && priceUsd !== null ? bal * priceUsd : null;

      return {
        symbol: stk.symbol,
        name: stk.name,
        category: stk.category ?? "other",
        address: stk.address,
        priceUsd,
        priceChange24h: quote?.change24h ?? undefined,
        bestSupplyApy,
        bestLendApy,
        bestLendProtocol,
        bestLendRewards,
        bestSupplyProtocol,
        supplyKindChip,
        bestBorrowApr,
        bestBorrowProtocol,
        borrowKindChip,
        totalLiquidityUsd,
        walletBalance: bal,
        walletBalanceUsd: balUsd,
        isNew,
        listedProtocols,
        hasLendingMarket: summary.hasLendingMarket,
        riskFlags,
        oracleVerified,
        protocolRates,
      };
    });
  }, [discoveredMarkets, walletBalances, showAllStocks, stockQuotes]);

  // All Markets Rows (strictly verified tokenized stocks)
  const allMarketsRows: AssetMarketRow[] = useMemo(() => {
    return stockRows;
  }, [stockRows]);

  // 2. Real Staking & Vault Opportunities (Beefy vaults, Aerodrome gauges, Pendle pools)
  const gaugeRows: GaugeRowData[] = useMemo(() => {
    const liveVaults = discoveredMarkets
      .filter(
        (m) =>
          (m.protocol === "beefy" || m.protocol === "aerodrome" || m.protocol === "pendle") &&
          m.status === "active"
      )
      .map((m) => {
        const stockSym = m.collateralAsset?.symbol || m.supplyAsset.symbol;
        return {
          id: m.marketId,
          pairName: m.supplyAsset.name || `${stockSym} Vault`,
          stockSymbol: stockSym,
          category: "equities",
          gaugeApr: m.supplyApy,
          average: m.average,
          tvlUsd: m.tvlUsd || m.liquidityUsd,
          rewardToken: m.protocol === "beefy" ? "BEEFY" : m.protocol === "pendle" ? "PENDLE" : "AERO",
          stakedAmount: 0,
          stakedUsd: 0,
          contractAddress: (m.contractAddress || m.supplyAsset.address) as `0x${string}`,
        };
      });

    return liveVaults;
  }, [discoveredMarkets]);


  // 4. Real On-chain User Positions
  const [userPositions, setUserPositions] = useState<UserProtocolPosition[]>([]);
  const [positionsErrors, setPositionsErrors] = useState<Record<string, string>>({});
  const [isLoadingPositions, setIsLoadingPositions] = useState<boolean>(false);
  const [isRefreshingPositions, setIsRefreshingPositions] = useState<boolean>(false);
  const [lastPositionsUpdated, setLastPositionsUpdated] = useState<number>(() => Date.now());
  const [positionsSecondsAgo, setPositionsSecondsAgo] = useState<number>(0);
  const [isWrongNetwork, setIsWrongNetwork] = useState<boolean>(false);

  // Check if wallet is on Base (8453 / 0x2105)
  useEffect(() => {
    if (!isConnected || typeof window === "undefined") {
      setIsWrongNetwork(false);
      return;
    }
    let alive = true;
    async function checkChain() {
      try {
        const providerType = (connType ?? "injected") as "farcaster" | "baseAccount" | "coinbase" | "metamask" | "injected";
        const provider = (await getEip1193Provider(providerType)) as {
          request: (args: { method: string }) => Promise<unknown>;
        } | null;
        if (provider?.request) {
          const chainId = (await provider.request({ method: "eth_chainId" })) as string;
          const normalized = chainId?.toLowerCase();
          if (alive) {
            setIsWrongNetwork(Boolean(normalized && normalized !== "0x2105" && normalized !== "8453"));
          }
        }
      } catch {
        if (alive) setIsWrongNetwork(false);
      }
    }
    void checkChain();
    return () => {
      alive = false;
    };
  }, [isConnected, connType]);

  const handleSwitchNetwork = async () => {
    try {
      const providerType = (connType ?? "injected") as "farcaster" | "baseAccount" | "coinbase" | "metamask" | "injected";
      const provider = (await getEip1193Provider(providerType)) as {
        request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
      } | null;
      if (provider) {
        await ensureBaseNetwork(provider);
        setIsWrongNetwork(false);
        if (userAddress) {
          void loadUserPositions(userAddress, true);
        }
      }
    } catch (e) {
      console.error("Failed to switch to Base network:", e);
    }
  };

  // The positions reader needs the discovered Morpho markets, but must not be re-created whenever they refresh
  const discoveredRef = useRef(discoveredMarkets);
  useEffect(() => {
    discoveredRef.current = discoveredMarkets;
  }, [discoveredMarkets]);

  // Master positions reader
  const loadUserPositions = useCallback(async (addr: string, isManual = false) => {
    if (isManual) setIsRefreshingPositions(true);
    else setIsLoadingPositions(true);

    try {
      const res = await fetchAllUserPositions(addr as `0x${string}`, discoveredRef.current);
      setUserPositions(res.positions);
      setPositionsErrors(res.errors);
      setLastPositionsUpdated(Date.now());
    } catch (err: unknown) {
      console.error("Failed to read user positions:", err);
      setUserPositions([]);
      setPositionsErrors({ Base: "Failed to connect to Base RPC" });
    } finally {
      setIsLoadingPositions(false);
      setIsRefreshingPositions(false);
    }
  }, []);

  // Manual refresh handler for header and asset detail view
  const handleManualRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await fetchDiscoveredMarkets(true, false);
      if (selectedStockSymbol) {
        await loadComparison(selectedStockSymbol, true);
      }
      if (userAddress) {
        void loadUserPositions(userAddress, true);
      }
      setLastUpdated(Date.now());
      setSecondsAgo(0);
    } finally {
      setTimeout(() => setIsRefreshing(false), 400);
    }
  }, [fetchDiscoveredMarkets, selectedStockSymbol, loadComparison, userAddress, loadUserPositions]);

  // Invalidate and clear immediately on disconnect or account switch
  useEffect(() => {
    if (!userAddress) {
      setUserPositions([]);
      setPositionsErrors({});
      setIsLoadingPositions(false);
      return;
    }
    void loadUserPositions(userAddress);
  }, [userAddress, loadUserPositions]);

  // Morpho loans can only be read once discovery has found the Morpho markets; read again then
  const morphoMarketCount = discoveredMarkets.filter((m) => m.protocol === "morpho" && m.morphoParams).length;
  useEffect(() => {
    if (userAddress && morphoMarketCount > 0) void loadUserPositions(userAddress);
  }, [userAddress, morphoMarketCount, loadUserPositions]);

  // Polling every 30s while document is visible
  useEffect(() => {
    if (!userAddress) return;
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void loadUserPositions(userAddress, true);
      }
    }, 30_000);
    return () => clearInterval(interval);
  }, [userAddress, loadUserPositions]);

  // Live timer for 'Xs ago'
  useEffect(() => {
    const t = setInterval(() => {
      setPositionsSecondsAgo(Math.floor((Date.now() - lastPositionsUpdated) / 1000));
    }, 1000);
    return () => clearInterval(t);
  }, [lastPositionsUpdated]);

  const handleRetryProtocol = async (protocol: string) => {
    if (!userAddress) return;
    setIsRefreshingPositions(true);
    try {
      let retryPositions: UserProtocolPosition[] = [];
      if (protocol.toLowerCase().includes("beefy")) {
        retryPositions = await readBeefyPositions(userAddress as `0x${string}`);
      } else if (protocol === "Aave V3") {
        retryPositions = await readAaveUsdcPositionRows(createBatchedBaseReadClient() as PublicClient, userAddress as `0x${string}`);
      } else if (protocol.toLowerCase().includes("aave")) {
        retryPositions = await readAavePositions(userAddress as `0x${string}`);
      } else if (protocol.toLowerCase().includes("aerodrome")) {
        retryPositions = await readAerodromeGaugePositions(userAddress as `0x${string}`);
      }
      setUserPositions((prev) => [
        ...prev.filter((p) => !p.protocolName.toLowerCase().includes(protocol.toLowerCase())),
        ...retryPositions,
      ]);
      setPositionsErrors((prev) => {
        const copy = { ...prev };
        delete copy[protocol];
        return copy;
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Retry failed";
      setPositionsErrors((prev) => ({ ...prev, [protocol]: msg }));
    } finally {
      setIsRefreshingPositions(false);
    }
  };

  // Open Level 3 Action Drawer for Stock Option
  const handleOpenStockDrawer = (option: StockLendingOption, tab: DrawerActionTab) => {
    // Linked-out venues never open an in-app form, and never get swapped for a look-alike vault.
    if (option.externalOnly) {
      window.open(option.sourceLink, "_blank", "noopener,noreferrer");
      return;
    }
    // LP vault options are pair positions: use Smart Deposit (one batch from USDC, the stock or
    // ETH) rather than asking for an LP token. Beefy vaults route directly (deposit + withdraw);
    // other pair venues deposit through the stock's Beefy vault.
    if (option.role === "lp_vault" && (tab === "supply" || (tab === "withdraw" && option.protocol === "beefy"))) {
      const route =
        option.protocol === "beefy"
          ? { vault: option.contractAddress, apy: option.supplyApy, sourceLink: option.sourceLink ?? "", viaStockVault: false }
          : resolvePairVault(
              {
                ...BASE_LENDING_MARKETS[0],
                id: option.id,
                name: `${option.protocolName} ${option.stockSymbol}-${option.loanSymbol}`,
                protocol: option.protocol,
                contractType: "aerodrome_gauge",
                contractAddress: option.contractAddress,
                supplyApy: option.supplyApy,
                protocolUrl: option.sourceLink ?? "",
                asset: { symbol: `${option.stockSymbol}-${option.loanSymbol}`, name: option.stockName, address: option.contractAddress, decimals: 18 },
                collateralAsset: { symbol: option.stockSymbol, name: option.stockName, address: option.stockAddress, decimals: 8, isStock: true },
              } as LendingMarket,
              discoveredMarkets,
              BASE_LENDING_MARKETS
            );
      if (route) {
        setSmartTarget({
          mode: "lp",
          vault: route.vault,
          stockSymbol: option.stockSymbol,
          apy: route.apy,
          venue: "Beefy on Aerodrome",
          sourceLink: route.sourceLink,
          initialTab: tab === "withdraw" ? "withdraw" : "deposit",
          note: route.viaStockVault
            ? `${option.protocolName} needs both ${option.stockSymbol} and ${option.loanSymbol}. This deposits through Beefy's ${option.stockSymbol} auto-compounder on Aerodrome, which manages that liquidity and reinvests the fees. The rate shown is the vault's.`
            : undefined,
        });
        return;
      }
    }
    setDrawerOption(option);
    setDrawerInitialTab(tab);
  };

  // Stock Markets explorer → the exact market in the in-app drawer (falls back to the protocol).
  const handleExplorerAction = (
    market: import("@/lib/lending/discovery/types").NormalizedMarket,
    action: "borrow" | "supply"
  ) => {
    const sym = (market.collateralAsset ?? market.supplyAsset).symbol;
    getUnifiedStockLendingComparison(sym, undefined, false, discoveredMarkets)
      .then((res) => {
        setComparison(res);
        const opt = res.options.find((o) => o.id === `${market.protocol}-${market.marketId}`);
        if (opt) handleOpenStockDrawer(opt, action);
        else window.open(market.sourceLink, "_blank", "noopener,noreferrer");
      })
      .catch(() => window.open(market.sourceLink, "_blank", "noopener,noreferrer"));
  };

  // Open Action Modal for non-stock markets or gauges
  const handleOpenMarketModal = (
    market: LendingMarket,
    action: "supply" | "withdraw" | "borrow" | "repay" | "stake" | "unstake"
  ) => {
    // Pair markets (e.g. NVDAc-USDC) are LP positions nobody holds as a token. Open Smart
    // Deposit instead: pay with USDC, the stock or ETH → swap the missing half → add liquidity
    // → stake, in one batch. Other venues for the same pair deposit through the stock's Beefy
    // vault. Withdrawing from a Beefy CLM "CoW pool" listing pulls its CLM shares straight
    // from the wallet (the drawer checks on-chain that the vault wraps that exact CLM).
    const route = resolvePairVault(market, discoveredMarkets, BASE_LENDING_MARKETS);
    const withdrawing = action === "withdraw" || action === "unstake";
    const cowPool = BASE_LENDING_MARKETS.some((m) => m.id === market.id && m.contractType === "aerodrome_gauge");
    if (route && !(withdrawing && route.viaStockVault && !cowPool)) {
      setSelectedMarketModal(null);
      setSmartTarget({
        mode: "lp",
        vault: route.vault,
        stockSymbol: route.stockSymbol,
        apy: route.apy,
        venue: "Beefy on Aerodrome",
        sourceLink: route.sourceLink,
        initialTab: withdrawing ? "withdraw" : "deposit",
        ...(withdrawing && route.viaStockVault && cowPool
          ? { withdrawFrom: "clm" as const, clm: market.contractAddress as `0x${string}` }
          : {}),
        note: withdrawing && route.viaStockVault
          ? `Withdraws your ${market.name} shares straight back to ${route.stockSymbol} and USDC (or all USDC). If you also hold the auto-compounder, switch between the two above.`
          : route.viaStockVault
          ? `${market.name} needs both ${route.stockSymbol} and USDC in the pool's ratio. This deposits through Beefy's ${route.stockSymbol}-USDC auto-compounder on Aerodrome, which manages that liquidity and reinvests the fees for you. The rate shown is the vault's.`
          : undefined,
      });
      return;
    }
    setSelectedMarketModal(market);
    setMarketModalAction(action);
  };

  // Yield finder and spotlight → exactly the pool that was clicked, never a look-alike.
  const handleExploreYieldOption = (option: { marketId?: string }) => {
    const market = discoveredMarkets.find((m) => m.marketId === option.marketId);
    if (!market) return;
    // Opened straight from the click: a tab opened after a fetch is blocked as a pop-up.
    if (market.externalOnly) {
      window.open(market.sourceLink, "_blank", "noopener,noreferrer");
      return;
    }
    setActiveTab("stocks");
    handleExplorerAction(market, market.type === "borrow" ? "borrow" : "supply");
  };

  // Current stock wallet balance for AssetDetailView
  const currentStockBalance = selectedStockSymbol ? walletBalances[selectedStockSymbol] ?? null : null;
  const currentStockBalanceUsd =
    selectedStockSymbol && currentStockBalance !== null && comparison
      ? currentStockBalance * comparison.navUsd
      : null;

  // Not "while loading": a wallet with nothing open would see the panel jump up and back down.
  // On My Stocks only a loan (it can be liquidated) or a problem goes above the stocks.
  const positionsFirst =
    isConnected &&
    (isWrongNetwork ||
      Object.keys(positionsErrors).length > 0 ||
      userPositions.some((p) => p.borrowedUsd > 0 || activeTab !== "portfolio"));
  // 2. YOUR POSITIONS & HEALTH (Real on-chain positions)
  const positionsPanel = (
    <PositionsPanel
      isConnected={isConnected}
      isWrongNetwork={isWrongNetwork}
      onSwitchNetwork={handleSwitchNetwork}
      isLoading={isLoadingPositions}
      positions={userPositions}
      errors={positionsErrors}
      onRetryProtocol={handleRetryProtocol}
      onRefresh={() => {
        if (userAddress) void loadUserPositions(userAddress, true);
      }}
      isRefreshing={isRefreshingPositions}
      lastUpdatedSecondsAgo={positionsSecondsAgo}
      onRequestConnect={onRequestConnect}
      onOpenAction={(marketId, action) => {
        // The USDC deposit is managed on the idle-USDC card, which sits on the markets tab.
        if (marketId === AAVE_USDC_POSITION_ID) {
          setActiveTab("markets");
          setSelectedStockSymbol(null);
          setOpenFold("idle");
          setTimeout(() => document.getElementById("idle-usdc-box")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
          return;
        }
        // Check if it's a gauge action
        const gaugeMatch = gaugeRows.find(
          (g) => g.id === marketId || g.contractAddress === marketId
        );
        if (gaugeMatch) {
          const market = BASE_LENDING_MARKETS.find(
            (m) => m.contractAddress === gaugeMatch.contractAddress
          ) ?? {
            id: gaugeMatch.id,
            name: `${gaugeMatch.pairName} Gauge`,
            protocol: "aerodrome",
            protocolLabel: "Aerodrome Finance",
            protocolBadge: "Slipstream Gauge",
            protocolAddress: gaugeMatch.contractAddress,
            protocolUrl: "https://aerodrome.finance",
            category: "stocks_stake",
            asset: {
              symbol: gaugeMatch.pairName,
              name: gaugeMatch.pairName,
              address: gaugeMatch.contractAddress,
              decimals: 18,
            },
            supplyApy: gaugeMatch.gaugeApr,
            stakingApr: gaugeMatch.gaugeApr,
            tvlUsd: gaugeMatch.tvlUsd,
            oracle: "Aerodrome TWAP",
            contractAddress: gaugeMatch.contractAddress,
            contractType: "aerodrome_gauge",
            builderAttributed: true,
            isStockFocus: true,
          };
          handleOpenMarketModal(
            market,
            action === "supply" ? "stake" : action === "withdraw" ? "unstake" : "stake"
          );
          return;
        }

        // Stock or lending market
        const pos = userPositions.find((p) => p.marketId === marketId || p.id === marketId);
        const sym = pos ? pos.assetSymbol : marketId.replace(/^pos-/, "");

        if (comparison && comparison.stockSymbol === sym && comparison.bestSupplyOption) {
          const opt =
            comparison.options.find((o) => o.id === marketId) ??
            ((action === "borrow" || action === "repay") && comparison.bestBorrowOption
              ? comparison.bestBorrowOption
              : comparison.bestSupplyOption);
          handleOpenStockDrawer(
            opt,
            action === "stake" || action === "unstake" ? "supply" : action
          );
        } else {
          getUnifiedStockLendingComparison(sym, undefined, false, discoveredMarkets)
            .then((res) => {
              setComparison(res);
              const opt =
                res.options.find((o) => o.id === marketId) ??
                ((action === "borrow" || action === "repay") && res.bestBorrowOption
                  ? res.bestBorrowOption
                  : (res.bestSupplyOption ?? res.options[0]));
              if (opt) {
                handleOpenStockDrawer(
                  opt,
                  action === "stake" || action === "unstake" ? "supply" : action
                );
              }
            })
            .catch((e) => {
              console.error("Failed to load position option:", e);
            });
        }
      }}
    />
  );

  const accountView = activeTab === "portfolio" || activeTab === "orders";

  // The view for the current tab: account pages show it in one box, Earn shows it inside its fold-out box.
  const showcase = (
    activeTab === "orders" ? (
      <AccountOrders app={app} onRequestConnect={onRequestConnect} />
    ) : activeTab === "portfolio" ? (
      /* MY STOCKS: holdings as one portfolio, target mix, rebalance, earn per stock */
      <div className="space-y-4">
        {userAddress && isLimitOrdersFeatureEnabled() && <AutomationStrip app={app} />}
        <StockPortfolio
          walletAddress={userAddress}
          onRequestConnect={onRequestConnect}
          rows={stockRows}
          markets={hasLiveMarkets ? discoveredMarkets : []}
          onSwap={app.handleTokenSwap}
          onBasketSell={app.handleBasketSell}
          connType={app.connType}
          onOpenStock={(symbol) => {
            setActiveTab("stocks");
            setSelectedStockSymbol(symbol);
          }}
        />
        <InviteEarnCard walletAddress={userAddress ?? null} />
      </div>
    ) : activeTab === "vaults" ? (
      /* STAKE & GAUGES VIEW */
      <GaugesTable
        gauges={gaugeRows}
        isConnected={isConnected}
        onRequestConnect={onRequestConnect}
        onOpenStake={(g) => {
          const market = BASE_LENDING_MARKETS.find((m) => m.contractAddress === g.contractAddress) ?? {
            id: g.id,
            name: `Stake ${g.pairName} Gauge`,
            protocol: "aerodrome",
            protocolLabel: "Aerodrome Finance",
            protocolBadge: "Slipstream Gauge",
            protocolAddress: g.contractAddress,
            protocolUrl: "https://aerodrome.finance",
            category: "stocks_stake",
            asset: { symbol: g.pairName, name: g.pairName, address: g.contractAddress, decimals: 18 },
            supplyApy: g.gaugeApr,
            stakingApr: g.gaugeApr,
            tvlUsd: g.tvlUsd,
            oracle: "Aerodrome TWAP",
            contractAddress: g.contractAddress,
            contractType: "aerodrome_gauge",
            builderAttributed: true,
            isStockFocus: true,
          };
          handleOpenMarketModal(market, "stake");
        }}
        onOpenUnstake={(g) => {
          const market = BASE_LENDING_MARKETS.find((m) => m.contractAddress === g.contractAddress) ?? {
            id: g.id,
            name: `Unstake ${g.pairName} Gauge`,
            protocol: "aerodrome",
            protocolLabel: "Aerodrome Finance",
            protocolBadge: "Slipstream Gauge",
            protocolAddress: g.contractAddress,
            protocolUrl: "https://aerodrome.finance",
            category: "stocks_stake",
            asset: { symbol: g.pairName, name: g.pairName, address: g.contractAddress, decimals: 18 },
            supplyApy: g.gaugeApr,
            stakingApr: g.gaugeApr,
            tvlUsd: g.tvlUsd,
            oracle: "Aerodrome TWAP",
            contractAddress: g.contractAddress,
            contractType: "aerodrome_gauge",
            builderAttributed: true,
            isStockFocus: true,
          };
          handleOpenMarketModal(market, "unstake");
        }}
      />
    ) : activeTab === "finder" ? (
      /* MULTI-PROTOCOL YIELD SCANNER */
      <YieldFinder
        markets={discoveredMarkets}
        gaugeRows={gaugeRows}
        stockRows={stockRows}
        isConnected={isConnected}
        onRequestConnect={onRequestConnect}
        onSelectPool={(pool) => handleExploreYieldOption({ marketId: pool.id })}
      />
    ) : activeTab === "compare" ? (
      /* REAL MULTI-PROTOCOL TOKENIZED STOCKS COMPARISON TOOL */
      <ProtocolCompareHub
        markets={hasLiveMarkets ? discoveredMarkets : []}
        onSelectStock={(symbol) => {
          setActiveTab("stocks");
          setSelectedStockSymbol(symbol);
        }}
        onRequestConnect={onRequestConnect}
      />
    ) : activeTab === "stocks" && selectedStockSymbol && comparison ? (
      /* LEVEL 2: ASSET DETAIL VIEW */
      <AssetDetailView
        comparison={comparison}
        onBack={() => setSelectedStockSymbol(null)}
        isConnected={isConnected}
        onRequestConnect={onRequestConnect}
        walletBalance={currentStockBalance}
        walletBalanceUsd={currentStockBalanceUsd}
        onOpenSupply={(opt) => handleOpenStockDrawer(opt, "supply")}
        onOpenBorrow={(opt) => handleOpenStockDrawer(opt, "borrow")}
        onOpenDetails={(opt) => handleOpenStockDrawer(opt, "supply")}
        onRefresh={handleManualRefresh}
        isRefreshing={isRefreshing || isLoadingComparison}
      />
    ) : (
      /* STOCKS: one searchable list; a row opens its markets, or the full comparison */
      <StockMarketsExplorer
        markets={discoveredMarkets}
        rows={allMarketsRows}
        loading={isLoadingBalances || isLoadingDiscovered}
        isConnected={isConnected}
        showAllStocks={showAllStocks}
        onToggleShowAllStocks={setShowAllStocks}
        protocolErrors={protocolErrors}
        onRetryProtocol={() => fetchDiscoveredMarkets(true)}
        onOpenStock={(symbol) => {
          setActiveTab("stocks");
          setSelectedStockSymbol(symbol);
        }}
        onAction={handleExplorerAction}
        onSmart={(t) => {
          const next = t.mode === "get" ? t.onContinue : undefined;
          // "Continue" closes this drawer, then opens the market's own drawer.
          setSmartTarget(t.mode === "get" && next ? { ...t, onContinue: () => (setSmartTarget(null), next()) } : t);
        }}
      />
    )
  );


  return (
    <div className="space-y-5 pb-16 animate-meridian-rise">
      {accountView ? (
        <PageHero
          title={activeTab === "orders" ? "Your orders" : "Your holdings"}
          subtitle={activeTab === "orders" ? "Open limit and stop orders and auto-invest plans. Cancel any time." : "Your stocks on Base, what they are worth now, and what they could earn."}
          actions={[{ label: "Buy or sell", href: "/explore#terminal", primary: true }]}
        />
      ) : (
        <>
          <EarnPools walletAddress={userAddress} connType={connType ?? null} onRequestConnect={onRequestConnect} />
          {/* The starter list has no rates: wait for live ones rather than show dashes. */}
          <SmartDepositSpotlight markets={hasLiveMarkets ? discoveredMarkets : []} loading={!hasLiveMarkets && isLoadingDiscovered} onOpen={setSmartTarget} />
        </>
      )}

      {accountView ? (
        <ProfileBox title={activeTab === "orders" ? "Open orders" : "Your stocks"} actions={<button type="button" onClick={() => void handleManualRefresh()} disabled={isRefreshing} className={`${PILL} cursor-pointer disabled:opacity-50`}>
            {isRefreshing ? "Refreshing…" : `Updated ${secondsAgo < 60 ? `${secondsAgo}s` : `${Math.floor(secondsAgo / 60)}m`} ago. Refresh`}
          </button>}>
          <div id="lending-view-tabs" className="scroll-mt-20 space-y-5">
            <LendingViewTabs value={activeTab} onChange={(newTab) => { setActiveTab(newTab); setSelectedStockSymbol(null); }} vaultsCount={gaugeRows.length} />
            {positionsFirst && activeTab === "portfolio" && positionsPanel}
            {showcase}
          </div>
        </ProfileBox>
      ) : (
        <div id="lending-view-tabs" className="scroll-mt-20 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3 px-1 pt-2">
            <div>
              <h2 className="text-lg font-black text-[var(--ink)]">More ways to earn</h2>
              <p className="text-xs text-[var(--ink-muted)]">Open a box to see its rates and act on it. Each one is a different way to use your money.</p>
            </div>
            <button type="button" onClick={() => void handleManualRefresh()} disabled={isRefreshing} className={`${PILL} cursor-pointer disabled:opacity-50`}>
            {isRefreshing ? "Refreshing…" : `Updated ${secondsAgo < 60 ? `${secondsAgo}s` : `${Math.floor(secondsAgo / 60)}m`} ago. Refresh`}
          </button>
          </div>

          {/* A loan that can be liquidated, or a problem reading positions, is never hidden in a fold. */}
          {positionsFirst && positionsPanel}

          <FoldBox
            id="idle-usdc-box"
            icon={PiggyBank}
            title="Earn on idle USDC"
            note="Lend spare USDC on Aave and earn interest. Take it back any time."
            open={openFold === "idle"}
            onToggle={() => toggleFold("idle")}
          >
            <IdleUsdc walletAddress={userAddress ?? null} connType={connType} onChanged={() => userAddress && void loadUserPositions(userAddress, true)} />
          </FoldBox>

          <FoldBox
            icon={HandCoins}
            title="Borrow or earn with your stocks"
            note="Borrow USDC against a stock, lend it out, or put it in a trading pool."
            aside={stockRows.length > 0 ? `${stockRows.length} stocks` : undefined}
            open={openFold === "stocks"}
            onToggle={() => toggleFold("stocks")}
          >
            <div className="space-y-4">
              {isConnected && (
                <button type="button" onClick={() => setActiveTab("portfolio")} className={`${PILL} cursor-pointer`}>
                  What can my stocks earn?
                </button>
              )}
              {(activeTab === "markets" || activeTab === "stocks") && showcase}
            </div>
          </FoldBox>

          <FoldBox
            icon={Layers}
            title="Vaults and staking"
            note="Stake pool tokens in Aerodrome and other vaults for extra rewards."
            aside={gaugeRows.length > 0 ? `${gaugeRows.length} vaults` : undefined}
            open={openFold === "vaults"}
            onToggle={() => toggleFold("vaults")}
          >
            {activeTab === "vaults" && showcase}
          </FoldBox>

          <FoldBox
            icon={ArrowLeftRight}
            title="Compare every protocol"
            note="See lending and borrowing rates side by side, or scan for the best yield."
            open={openFold === "compare"}
            onToggle={() => toggleFold("compare")}
          >
            <div className="space-y-4">
              <div role="tablist" aria-label="Ways to compare" className="flex gap-2">
                {([["compare", "Side by side"], ["finder", "Yield scanner"]] as const).map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={activeTab === id} onClick={() => setActiveTab(id)} className={`${activeTab === id ? PILL_MAIN : PILL} cursor-pointer`}>
                    {label}
                  </button>
                ))}
              </div>
              {(activeTab === "compare" || activeTab === "finder") && showcase}
            </div>
          </FoldBox>

          {!positionsFirst && (
            <FoldBox
              icon={ShieldCheck}
              title="Your loans and health"
              note="What you have lent and borrowed, and how safe each loan is."
              open={openFold === "positions"}
              onToggle={() => toggleFold("positions")}
            >
              {positionsPanel}
            </FoldBox>
          )}
        </div>
      )}

      {accountView && !positionsFirst && activeTab !== "orders" && isConnected && positionsPanel}

      {accountView && <AccountSettings />}

      {/* Smart Deposit for pair vaults + "Get {stock}" first, all in-app */}
      <SmartVaultDrawer
        target={smartTarget}
        onClose={() => setSmartTarget(null)}
        connType={connType}
        userAddress={userAddress}
        onRequestConnect={onRequestConnect}
        onDone={(msg) => {
          showToast(msg, "Attributed with Base Builder Code");
          void fetchDiscoveredMarkets(true, true);
        }}
      />

      {/* 5. LEVEL 3: ACTION DRAWER (Stock Lending & Borrowing) */}
      {drawerOption && (
        <ActionDrawer
          isOpen={!!drawerOption}
          onClose={() => setDrawerOption(null)}
          option={drawerOption}
          initialTab={drawerInitialTab}
          userAddress={userAddress}
          connType={connType}
          onRequestConnect={onRequestConnect}
          onSuccess={() => {
            showToast("Transaction executed successfully!", "Attributed with Base Builder Code");
            void fetchDiscoveredMarkets(true, true);
            if (selectedStockSymbol) {
              loadComparison(selectedStockSymbol, true);
            }
            if (userAddress) {
              void loadUserPositions(userAddress, true);
            }
          }}
        />
      )}

      {/* 6. GENERAL / GAUGE MARKET ACTION MODAL */}
      {selectedMarketModal && (
        <LendingActionModal
          market={selectedMarketModal}
          initialAction={marketModalAction}
          userAddress={userAddress}
          connType={connType}
          onClose={() => setSelectedMarketModal(null)}
          onRequestConnect={onRequestConnect}
          onGetAsset={(asset, act) => {
            const m = selectedMarketModal;
            setSelectedMarketModal(null);
            setSmartTarget({
              mode: "get",
              token: asset.address as `0x${string}`,
              symbol: asset.symbol,
              decimals: asset.decimals,
              purpose: `${act} on ${m.protocolLabel}`,
              onContinue: () => {
                setSmartTarget(null);
                handleOpenMarketModal(m, act);
              },
            });
          }}
          onSuccess={() => {
            showToast("Market transaction confirmed!", "Attributed with Base Builder Code");
            void fetchDiscoveredMarkets(true, true);
            if (selectedStockSymbol) {
              loadComparison(selectedStockSymbol, true);
            }
            if (userAddress) {
              void loadUserPositions(userAddress, true);
            }
          }}
        />
      )}
    </div>
  );
}
