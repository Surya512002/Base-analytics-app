"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ArrowDownUp,
  ChevronDown,
  Loader2,
  Settings2,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  RotateCcw,
} from "lucide-react";
import { formatUnits } from "viem";
import type { WalletAppState } from "@/hooks/useWalletApp";
import type { LaunchedToken } from "@/lib/launchpad/types";
import { fetchSwapQuote, type LaunchDex } from "@/lib/api/launchpad-client";
import { ERC20_ABI } from "@/lib/constants/contracts";
import { captureTokenReferrerFromUrl, readTokenReferrer } from "@/lib/utils/referral";
import { dexLabel, type SwapVenue } from "@/lib/launchpad/dex";
import { fetchErc20Decimals, knownErc20Decimals } from "@/lib/launchpad/erc20-meta";
import { createBasePublicClient } from "@/lib/utils/base-rpc";
import { formatUsd, formatTokenAmount, tokenUnits } from "@/lib/launchpad/format";
import ShareCount from "@/components/stocks/ShareCount";
import StockMarketCheck from "@/components/stocks/StockMarketCheck";
import { computeSwapUsd } from "@/lib/launchpad/swap-display";
import { getPlatformFeeBps } from "@/lib/constants/launchpad";
import { getStockTradability } from "@/lib/stocks/stock-tradability";
import { DEFAULT_STOCK_COMPLIANCE } from "@/lib/stocks/compliance";
import { fetchTokenPairs } from "@/lib/api/launchpad-token-client";
import SwapPreviewModal from "@/components/swap/SwapPreviewModal";
import {
  CounterAvatar,
  ETH_COUNTER,
  counterDecimalsOf,
  counterSymbol,
  sameCounter,
  type SwapCounter,
} from "@/components/launchpad/TokenPickerDialog";
import {
  amountFromBalanceFraction,
  amountFromRawBalanceFraction,
  formatTokenBalanceDisplay,
  sanitizeTokenAmountInput,
} from "@/lib/launchpad/token-amount";
import {
  launchedToCounter,
  normalizeEthWeth,
  resolveDexSwapRoute,
} from "@/lib/launchpad/dex-swap-params";
import TokenSelectorModal from "./TokenSelectorModal";
import type { TokenHolding } from "@/hooks/useWalletHoldings";
import { tokenPriceUsd } from "@/lib/utils/pair-price";
import { useCompliance } from "@/hooks/useCompliance";
import StockRiskModal from "@/components/compliance/StockRiskModal";
import { getTokenizedStockByAddress, getTokenizedStockBySymbol } from "@/lib/stocks/tokenized-stocks-registry";
import { isVerifiedBaseToken } from "@/lib/swap/verified-tokens";
import VerifiedBadge from "@/components/ui/VerifiedBadge";
import { computeTradeSafety } from "@/lib/markets/price-impact-service";
import { DEFAULT_SLIPPAGE_PCT, floorFor, rememberQuote, type ShownQuote } from "@/lib/swap/price-guard";
import { ROUTE_OPTIONS } from "@/components/swap/RouterPanel";
import { QUICK_USD_AMOUNTS, USDC_PAY, isListedStock, stockTradeLabel } from "@/lib/swap/quick-trade";
import SellBackNotice from "@/components/swap/SellBackNotice";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { useCostBasis } from "@/hooks/useCostBasis";
import { SaleCost } from "@/components/stocks/CostNotes";
import TradeSummary, { type FinishedTrade } from "@/components/swap/TradeSummary";
import { readReceived } from "@/lib/swap/after-trade";
import { useBuySellBack } from "@/hooks/useBuySellBack";
import { sellBackLossPct, thinLevel } from "@/lib/stocks/sell-back";

const SLIPPAGE_PRESETS = ["0.1", "0.5", "1", "3"];
/** One-tap pay amounts when paying with ETH. */
const QUICK_ETH_AMOUNTS = ["0.01", "0.05", "0.1", "0.5"];
const MAX_ETH_FRACTION = 0.97;
const MAX_TOKEN_FRACTION = 0.995;
const USDC_PAY_ADDRESS = USDC_BASE.toLowerCase();
const DOLLAR_PEGGED = new Set(["USDC", "USDT", "DAI", "USDBC", "USDbC", "USDS", "USDE"]);
const QUOTE_REFRESH_INTERVAL_SEC = 15;

function defaultFromAmount(counter?: SwapCounter | null): string {
  if (!counter || counter.kind === "eth") return "0.01";
  // A whole share can be more than the wallet holds, so a stock sale starts empty with percent buttons.
  if (isListedStock(counter)) return "";
  const sym = counter.symbol ? counter.symbol.toUpperCase() : "";
  return DOLLAR_PEGGED.has(sym) ? "20" : "1";
}

const quickChip = (on: boolean) =>
  `tap-target cursor-pointer rounded-full border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
    on
      ? "border-[var(--brand)] bg-[var(--brand)] text-white"
      : "border-[var(--border-subtle)] bg-[var(--surface)] text-[var(--ink-muted)] hover:border-[var(--brand)]/50 hover:text-[var(--ink)]"
  }`;

function parseSlippageBps(raw: string): number {
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0) return 100;
  return Math.round(Math.min(50, Math.max(0.1, n)) * 100);
}

function formatUsdSide(value: number | null): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  return formatUsd(value);
}

interface DexSwapCardProps {
  app: WalletAppState;
  guestMode?: boolean;
  onRequestConnect?: () => void;
  prefillToken?: LaunchedToken | null;
  prefillReceiveCounter?: SwapCounter | null;
  onPrefillReceiveApplied?: () => void;
  prefillFromCounter?: SwapCounter | null;
  onPrefillFromApplied?: () => void;
  holdings?: TokenHolding[];
  currentBuyToken?: SwapCounter | null;
  onBuyTokenChange?: (counter: SwapCounter | null) => void;
  onSellTokenChange?: (counter: SwapCounter | null) => void;
  loadingBuyMetadata?: boolean;
  loadingSellMetadata?: boolean;
  initialAmount?: string | null;
  /** Set when the router is chosen outside the card (the Swap page's side panel). */
  dex?: LaunchDex;
  onActiveDexChange?: (venue: SwapVenue | null) => void;
  /** Smaller amounts, for a narrow column beside a chart. */
  compact?: boolean;
  /** The page already shows the stock's price box (Base vs stock market price), so don't repeat it. */
  pagePricesShown?: boolean;
}

export default function DexSwapCard({
  app,
  guestMode = false,
  onRequestConnect,
  prefillToken,
  prefillReceiveCounter,
  onPrefillReceiveApplied,
  prefillFromCounter,
  onPrefillFromApplied,
  holdings = [],
  currentBuyToken,
  onBuyTokenChange,
  onSellTokenChange,
  loadingBuyMetadata = false,
  loadingSellMetadata: _loadingSellMetadata = false,
  initialAmount,
  dex: chosenDex,
  onActiveDexChange,
  compact = false,
  pagePricesShown = false,
}: DexSwapCardProps) {
  const { wallet, walletCore, swapLoading, handleTokenSwap } = app;

  const [from, setFrom] = useState<SwapCounter>(ETH_COUNTER);
  const [to, setTo] = useState<SwapCounter | null>(currentBuyToken ?? null);
  const [pickerSide, setPickerSide] = useState<"from" | "to" | null>(null);
  const [amount, setAmount] = useState(initialAmount && parseFloat(initialAmount) > 0 ? initialAmount : "0.01");
  const [slippage, setSlippage] = useState(String(DEFAULT_SLIPPAGE_PCT));

  useEffect(() => {
    if (initialAmount && parseFloat(initialAmount) > 0) {
      setAmount(initialAmount);
    }
  }, [initialAmount]);
  const [ownDex, setDex] = useState<LaunchDex>("auto");
  const dex = chosenDex ?? ownDex;
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showSwapPreview, setShowSwapPreview] = useState(false);
  const [invertRate, setInvertRate] = useState(false);
  const [flipDegree, setFlipDegree] = useState(0);

  // Quote State
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteOut, setQuoteOut] = useState<string | null>(null);
  const [quoteOutUnits, setQuoteOutUnits] = useState(0);
  // The minimum behind the numbers on screen, so the send cannot be worse than what was reviewed.
  const shownQuote = useRef<ShownQuote | null>(null);
  const [minReceive, setMinReceive] = useState<string | null>(null);
  const [hasLiquidity, setHasLiquidity] = useState<boolean | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [activeDex, setActiveDex] = useState<SwapVenue | null>(null);
  const [quoteImpactBps, setQuoteImpactBps] = useState<number | null>(null);
  const [isLaunchedToken, setIsLaunchedToken] = useState(false);
  const [referrer, setReferrer] = useState<string | null>(null);

  useEffect(() => {
    onActiveDexChange?.(hasLiquidity ? activeDex : null);
  }, [activeDex, hasLiquidity, onActiveDexChange]);

  // 15-second Refresh Countdown Ring
  const [countdown, setCountdown] = useState(QUOTE_REFRESH_INTERVAL_SEC);

  // Balances & Prices
  const [balanceTick, setBalanceTick] = useState(0);
  const [fromBalance, setFromBalance] = useState(0);
  const [fromBalanceRaw, setFromBalanceRaw] = useState<bigint>(BigInt(0));
  const [ethUsd, setEthUsd] = useState(0);
  const [fromTokenUsd, setFromTokenUsd] = useState<number | null>(null);
  const [pageTokenUsd, setPageTokenUsd] = useState<number | null>(null);
  const [readDecimals, setReadDecimals] = useState<{ address: string; n: number } | null>(null);

  // Transaction Status Animation State
  const [txSuccessHash, setTxSuccessHash] = useState<string | null>(null);
  const [confirmHighImpact, setConfirmHighImpact] = useState(false);
  const [finished, setFinished] = useState<(FinishedTrade & { key: string }) | null>(null);
  const [acceptThin, setAcceptThin] = useState(false);
  /** Which buy the quote on screen belongs to. */
  const [quotedKey, setQuotedKey] = useState<string | null>(null);

  // Ref to prevent circular state ping-pong between parent and child
  const lastBuyPropRef = useRef<SwapCounter | null>(currentBuyToken ?? null);
  // Starts empty so a token given on the first render (the Sell side of Markets) is applied too.
  const lastFromPropRef = useRef<SwapCounter | null>(null);

  // Sync with external buy token pick (e.g. from Popular chips, URL params, or prefill)
  useEffect(() => {
    if (!currentBuyToken) return;
    setTo(currentBuyToken);
    lastBuyPropRef.current = currentBuyToken;
  }, [currentBuyToken]);

  const route = useMemo(() => {
    if (!to) return null;
    return resolveDexSwapRoute(from, to);
  }, [from, to]);

  const fromDecimals = counterDecimalsOf(from);

  // Reset high impact acknowledgement when pair or amount changes
  useEffect(() => {
    setConfirmHighImpact(false);
    setAcceptThin(false);
  }, [amount, from, to]);

  // Handle prefill tokens
  useEffect(() => {
    if (!prefillFromCounter) return;
    if (!lastFromPropRef.current || !sameCounter(prefillFromCounter, lastFromPropRef.current)) {
      lastFromPropRef.current = prefillFromCounter;
      setFrom(prefillFromCounter);
      setAmount(defaultFromAmount(prefillFromCounter));
      onPrefillFromApplied?.();
      onSellTokenChange?.(prefillFromCounter);
    }
  }, [prefillFromCounter, onPrefillFromApplied, onSellTokenChange]);

  useEffect(() => {
    if (!prefillReceiveCounter) return;
    if (!lastBuyPropRef.current || !sameCounter(prefillReceiveCounter, lastBuyPropRef.current)) {
      lastBuyPropRef.current = prefillReceiveCounter;
      setTo(prefillReceiveCounter);
      onBuyTokenChange?.(prefillReceiveCounter);
      onPrefillReceiveApplied?.();
    }
  }, [prefillReceiveCounter, onPrefillReceiveApplied, onBuyTokenChange]);

  useEffect(() => {
    if (!prefillToken) return;
    const nextTo = launchedToCounter(prefillToken);
    if (sameCounter(normalizeEthWeth(nextTo), normalizeEthWeth(from))) {
      setFrom(ETH_COUNTER);
      lastFromPropRef.current = ETH_COUNTER;
      onSellTokenChange?.(ETH_COUNTER);
    }
    lastBuyPropRef.current = nextTo;
    setTo(nextTo);
    onBuyTokenChange?.(nextTo);
    setAmount(defaultFromAmount(from));
    setIsLaunchedToken(true);
    captureTokenReferrerFromUrl(prefillToken.address);
    setReferrer(readTokenReferrer(prefillToken.address));
  }, [prefillToken?.address]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!route?.pageToken.address) return;
    captureTokenReferrerFromUrl(route.pageToken.address);
    setReferrer(readTokenReferrer(route.pageToken.address));
  }, [route?.pageToken.address]);

  // Fetch ETH price
  useEffect(() => {
    let alive = true;
    void fetch("/api/launchpad/eth-price", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { ethUsd?: number }) => {
        if (!alive) return;
        if (d.ethUsd && d.ethUsd > 0) setEthUsd(d.ethUsd);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // The page token's decimals, for this token only: a stale or guessed 18 on an 8-decimal stock
  // turns a $1 sell into a quote for the whole pool. Stocks are known at once; others are read.
  const pageAddress = route?.pageToken.address.toLowerCase() ?? "";
  const decimalsNow = pageAddress
    ? knownErc20Decimals(pageAddress) ?? (readDecimals?.address === pageAddress ? readDecimals.n : null)
    : null;
  const decimalsReady = decimalsNow != null;
  const pageDecimals = decimalsNow ?? 18;
  useEffect(() => {
    if (!route || knownErc20Decimals(pageAddress) != null) return;
    let alive = true;
    void fetchErc20Decimals(pageAddress as `0x${string}`, route.pageToken.decimals).then((n) => {
      if (alive) setReadDecimals({ address: pageAddress, n });
    });
    return () => {
      alive = false;
    };
  }, [route, pageAddress]);

  // Fetch USD prices for from and to tokens
  useEffect(() => {
    if (from.kind !== "token") {
      setFromTokenUsd(null);
      return;
    }
    const sym = from.symbol.toUpperCase();
    if (DOLLAR_PEGGED.has(sym) || sym === "WETH") {
      setFromTokenUsd(null);
      return;
    }
    let alive = true;
    void fetchTokenPairs(from.address)
      .then((d) => {
        if (!alive) return;
        setFromTokenUsd(tokenPriceUsd(d.pairs, from.address));
      })
      .catch(() => {
        if (alive) setFromTokenUsd(null);
      });
    return () => {
      alive = false;
    };
  }, [from]);

  useEffect(() => {
    if (!route) {
      setPageTokenUsd(null);
      return;
    }
    let alive = true;
    void fetchTokenPairs(route.pageToken.address)
      .then((d) => {
        if (!alive) return;
        setPageTokenUsd(tokenPriceUsd(d.pairs, route.pageToken.address));
      })
      .catch(() => {
        if (alive) setPageTokenUsd(null);
      });
    return () => {
      alive = false;
    };
  }, [route]);

  const fromUsd = useMemo(() => {
    if (from.kind === "eth") return ethUsd || null;
    const sym = from.symbol.toUpperCase();
    if (DOLLAR_PEGGED.has(sym)) return 1;
    if (sym === "WETH") return ethUsd || null;
    return fromTokenUsd;
  }, [from, ethUsd, fromTokenUsd]);

  const toUsd = useMemo(() => {
    if (!to) return null;
    if (to.kind === "eth") return ethUsd || null;
    const sym = to.symbol.toUpperCase();
    if (DOLLAR_PEGGED.has(sym)) return 1;
    if (sym === "WETH") return ethUsd || null;
    return pageTokenUsd;
  }, [to, ethUsd, pageTokenUsd]);

  const counterUsd = useMemo(() => {
    if (!route) return 0;
    return (route.direction === "buy" ? fromUsd : toUsd) ?? 0;
  }, [route, fromUsd, toUsd]);

  const ethBalance = useMemo(() => {
    const bal = walletCore?.balance ?? wallet?.balance;
    if (!bal) return 0;
    const n = parseFloat(bal);
    return Number.isFinite(n) ? n : 0;
  }, [walletCore?.balance, wallet?.balance]);

  // Read onchain balance for sell asset
  useEffect(() => {
    if (!wallet) {
      setFromBalance(0);
      setFromBalanceRaw(BigInt(0));
      return;
    }
    let alive = true;
    void (async () => {
      if (from.kind === "eth") {
        try {
          const pub = createBasePublicClient();
          const wei = await pub.getBalance({ address: wallet.address as `0x${string}` });
          const human = parseFloat(formatUnits(wei, 18));
          if (!alive) return;
          setFromBalance(Number.isFinite(human) ? human : ethBalance);
          setFromBalanceRaw(wei);
        } catch {
          if (!alive) return;
          setFromBalance(ethBalance);
          setFromBalanceRaw(BigInt(0));
        }
        return;
      }
      try {
        const pub = createBasePublicClient();
        const raw = await pub.readContract({
          address: from.address as `0x${string}`,
          abi: ERC20_ABI,
          functionName: "balanceOf",
          args: [wallet.address as `0x${string}`],
        });
        const human = parseFloat(formatUnits(raw, fromDecimals));
        if (!alive) return;
        setFromBalance(Number.isFinite(human) ? human : 0);
        setFromBalanceRaw(raw);
      } catch {
        if (!alive) return;
        setFromBalance(0);
        setFromBalanceRaw(BigInt(0));
      }
    })();
    return () => {
      alive = false;
    };
  }, [wallet, from, fromDecimals, ethBalance, balanceTick, activeDex]);

  const quoteAmountDecimals =
    route?.direction === "sell" ? pageDecimals : route?.counterDecimals ?? fromDecimals;
  const quoteAmount = useMemo(
    () => sanitizeTokenAmountInput(amount, quoteAmountDecimals),
    [amount, quoteAmountDecimals]
  );

  // Fetch quote
  const executeQuoteFetch = useCallback(
    async (isBackground = false) => {
      if (!route || !decimalsReady || !quoteAmount || parseFloat(quoteAmount) <= 0) {
        setQuoteOut(null);
        setMinReceive(null);
        setHasLiquidity(null);
        setQuoteError(null);
        setActiveDex(null);
        setQuoteImpactBps(null);
        setQuoteLoading(false);
        return;
      }

      if (!isBackground) setQuoteLoading(true);

      try {
        const q = await fetchSwapQuote({
          token: route.pageToken.address,
          direction: route.direction,
          amount: quoteAmount,
          decimals: pageDecimals,
          slippageBps: parseSlippageBps(slippage),
          dex,
          referrer,
          taker: wallet?.address,
          counterDecimals: route.counterDecimals,
          payAsset: route.payAsset,
          receiveAsset: route.receiveAsset,
          payToken: route.payToken,
          receiveToken: route.receiveToken,
        });

        setQuoteLoading(false);
        setHasLiquidity(q.hasLiquidity);
        setQuoteError(q.hasLiquidity ? null : q.error ?? "No route with sufficient liquidity");
        setActiveDex(q.dex ?? null);
        setQuoteImpactBps(q.priceImpactBps ?? null);
        setIsLaunchedToken(Boolean(q.isLaunchedToken));

        setQuotedKey(q.hasLiquidity ? [route.pageToken.address, route.payAsset, route.payToken, quoteAmount, dex].join("|") : null);
        const outDec =
          q.outDecimals ?? (route.direction === "buy" ? pageDecimals : route.counterDecimals);
        shownQuote.current = q.hasLiquidity
          ? rememberQuote([route.pageToken.address, route.direction, quoteAmount, slippage, dex, route.payAsset, route.receiveAsset, route.payToken, route.receiveToken].join("|"), q.amountOutMinimum)
          : null;
        if (q.hasLiquidity && q.amountOut) {
          setQuoteOut(formatTokenAmount(q.amountOut, outDec));
          setQuoteOutUnits(tokenUnits(q.amountOut, outDec));
          setMinReceive(
            q.amountOutMinimum ? formatTokenAmount(q.amountOutMinimum, outDec) : null
          );
        } else {
          setQuoteOut(null);
          setMinReceive(null);
        }
        setCountdown(QUOTE_REFRESH_INTERVAL_SEC);
      } catch {
        setQuoteLoading(false);
        setHasLiquidity(false);
        setQuoteError("Network error — retrying shortly");
      }
    },
    [route, decimalsReady, quoteAmount, pageDecimals, slippage, dex, referrer, wallet?.address]
  );

  // Debounced quote fetch when inputs change
  useEffect(() => {
    const timer = setTimeout(() => {
      void executeQuoteFetch(false);
    }, 300);
    return () => clearTimeout(timer);
  }, [executeQuoteFetch]);

  // 15-second auto-refresh countdown
  useEffect(() => {
    if (!route || !quoteAmount || parseFloat(quoteAmount) <= 0) return;

    const interval = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          void executeQuoteFetch(true);
          return QUOTE_REFRESH_INTERVAL_SEC;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [route, quoteAmount, executeQuoteFetch]);

  // Flip Sell and Buy
  const flipPair = () => {
    if (!to) return;
    setFlipDegree((d) => d + 180);
    const nextFrom = to;
    const nextTo = from;
    lastBuyPropRef.current = nextTo;
    lastFromPropRef.current = nextFrom;
    setFrom(nextFrom);
    setTo(nextTo);
    setAmount(defaultFromAmount(nextFrom));
    setQuoteOut(null);
    setMinReceive(null);
    onBuyTokenChange?.(nextTo);
    onSellTokenChange?.(nextFrom);
  };

  const handleSetPct = (fraction: number) => {
    const effFraction =
      fraction < 0
        ? from.kind === "eth"
          ? MAX_ETH_FRACTION
          : fromBalanceRaw > BigInt(0)
            ? MAX_TOKEN_FRACTION
            : 1
        : fraction;

    const nextAmount =
      from.kind !== "eth" && fromBalanceRaw > BigInt(0)
        ? amountFromRawBalanceFraction(fromBalanceRaw, fromDecimals, effFraction)
        : amountFromBalanceFraction(fromBalance, fromDecimals, effFraction);
    setAmount(nextAmount);
  };

  const payAmountNum = parseFloat(amount);
  const quoteOutNum = quoteOut != null ? quoteOutUnits : null;

  const { payUsd, receiveUsd } = useMemo(
    () =>
      computeSwapUsd({
        direction: route?.direction ?? "buy",
        payAmount: payAmountNum,
        quoteOut: quoteOutNum,
        counterUsd,
        feeBps: getPlatformFeeBps(isLaunchedToken),
      }),
    [route?.direction, payAmountNum, quoteOutNum, counterUsd, isLaunchedToken]
  );

  const priceImpactPct = useMemo(
    () => (quoteImpactBps == null ? null : quoteImpactBps / 100),
    [quoteImpactBps]
  );

  const tradeSafety = useMemo(
    () => computeTradeSafety(priceImpactPct),
    [priceImpactPct]
  );

  // A stock bought into a thin pool can be worth far less the moment you own it, so it is checked first.
  const stockBuyKey =
    route?.direction === "buy" && isListedStock(to) && !isListedStock(from) && hasLiquidity !== false && payAmountNum > 0
      ? [route.pageToken.address, route.payAsset, route.payToken, quoteAmount, dex].join("|")
      : null;
  const sellBack = useBuySellBack({ buyKey: stockBuyKey, quotedKey, token: route?.pageToken.address ?? "", decimals: pageDecimals, units: quoteOutUnits });
  const spentUsd = fromUsd != null && payAmountNum > 0 ? payAmountNum * fromUsd : null;
  const sellBackLoss = sellBackLossPct(spentUsd, sellBack.backUsd);
  // Selling a stock for dollars: what this quote returns against what those tokens cost.
  const sellingForUsd = route?.direction === "sell" && isListedStock(from) && to?.kind === "token" && to.address.toLowerCase() === USDC_PAY_ADDRESS;
  const cost = useCostBasis(sellingForUsd && !guestMode ? wallet?.address : null, balanceTick);
  const saleQuoted = sellingForUsd && hasLiquidity === true && quotedKey === [route.pageToken.address, route.payAsset, route.payToken, quoteAmount, dex].join("|");
  const needsThinAccept = Boolean(stockBuyKey) && thinLevel(sellBackLoss) === "very-thin" && !acceptThin;

  const insufficientBalance =
    Boolean(wallet) &&
    !guestMode &&
    Number.isFinite(payAmountNum) &&
    payAmountNum > 0 &&
    payAmountNum > fromBalance;

  const stockTradability = useMemo(() => {
    if (to && to.kind === "token" && to.symbol.endsWith("c")) {
      return getStockTradability(to.address);
    }
    if (from && from.kind === "token" && from.symbol.endsWith("c")) {
      return getStockTradability(from.address);
    }
    return null;
  }, [to, from]);
  // The static pool list lags new deployments (stock/USDC pools on the newer Slipstream), so the
  // chain decides: a small probe quote runs on open, and "no pool" shows only when neither the probe
  // nor the user's live quote finds a route.
  const [probeHasRoute, setProbeHasRoute] = useState<boolean | null>(null);
  const noPoolListed = stockTradability?.status === "no_pool";
  const noPoolToken = noPoolListed ? stockTradability?.address : undefined;
  useEffect(() => {
    setProbeHasRoute(null);
    if (!noPoolToken) return;
    let live = true;
    fetchSwapQuote({ token: noPoolToken, direction: "buy", amount: "0.002", decimals: 18, slippageBps: 100, payAsset: "eth" })
      .then((q) => live && setProbeHasRoute(Boolean(q.hasLiquidity)))
      .catch(() => live && setProbeHasRoute(false));
    return () => {
      live = false;
    };
  }, [noPoolToken]);
  const stockHasNoPool = noPoolListed && hasLiquidity !== true && probeHasRoute === false;

  const compliance = useCompliance();

  const isStockToken = useCallback((counter: SwapCounter | null | undefined): boolean => {
    if (!counter || counter.kind !== "token") return false;
    return counter.symbol.endsWith("c") || !!getTokenizedStockBySymbol(counter.symbol);
  }, []);

  const isStockBuy = isStockToken(to);
  const isStockSell = isStockToken(from);
  const isStockInvolved = isStockBuy || isStockSell;
  const isStockSwapDisabled = !compliance.status.features["stocks.swap"];
  // A restricted location blocks both directions; a pause or switched-off feature only blocks buying.
  // By address, so a token whose name merely ends in "c" can still be sold.
  const listedStock = [to, from].find((c) => c?.kind === "token" && Boolean(getTokenizedStockByAddress(c.address)));
  const isStockTradeRestricted =
    (Boolean(listedStock) && compliance.status.locationBlocked) ||
    (isStockBuy && (isStockSwapDisabled || (compliance.isRestricted && !compliance.canEnter)));

  // Primary Action Button Label & State
  const buttonState = useMemo(() => {
    if (guestMode || !wallet) {
      return { label: "Connect wallet", disabled: false, action: "connect" };
    }
    if (!to) {
      return { label: "Select buy token", disabled: true, action: "select_token" };
    }
    if (!route) {
      return { label: "Select different tokens", disabled: true, action: "same_tokens" };
    }
    if (isStockTradeRestricted) {
      if (isStockSwapDisabled) {
        return { label: "Stock Swaps Temporarily Disabled", disabled: true, action: "swap_disabled" };
      }
      return { label: "Tokenized stock features are not available in your region", disabled: true, action: "region_restricted" };
    }
    if (stockHasNoPool) {
      return { label: "No DEX Liquidity Pool Yet", disabled: true, action: "no_pool" };
    }
    if (stockTradability && stockTradability.status === "restricted") {
      return { label: "Transfers Restricted", disabled: true, action: "restricted" };
    }
    if (!amount || payAmountNum <= 0) {
      return { label: "Enter an amount", disabled: true, action: "enter_amount" };
    }
    if (insufficientBalance) {
      return { label: `Insufficient ${counterSymbol(from)}`, disabled: true, action: "insufficient" };
    }
    if (quoteLoading && !quoteOut) {
      return { label: "Fetching best route…", disabled: true, action: "loading_quote" };
    }
    if (hasLiquidity === false) {
      return { label: "No Route Available", disabled: true, action: "no_route" };
    }
    if (swapLoading) {
      return { label: "Confirming in wallet…", disabled: true, action: "confirming" };
    }
    if (tradeSafety.tier === "critical" && !confirmHighImpact) {
      return {
        label: `Critical Impact (${tradeSafety.impactPct}%) — Acknowledge Risk Below`,
        disabled: true,
        action: "high_impact_blocked",
      };
    }

    if (stockBuyKey && sellBack.checking) {
      return { label: "Checking sell-back…", disabled: true, action: "checking_sell_back" };
    }
    if (needsThinAccept) {
      return { label: "Very thin stock: accept the loss above", disabled: true, action: "thin_blocked" };
    }

    // No separate approval step: the swap itself adds an exact approval for the contract the
    // final route really uses (it can differ from the default router), and browser wallets
    // get it bundled into one atomic order.

    const stockLabel = stockTradeLabel({
      fromSymbol: counterSymbol(from),
      toSymbol: counterSymbol(to),
      amount: payAmountNum,
      payIsDollar: DOLLAR_PEGGED.has(counterSymbol(from).toUpperCase()),
      fromIsStock: isListedStock(from),
      toIsStock: isListedStock(to),
    });
    return { label: stockLabel ?? `Swap ${counterSymbol(from)} → ${counterSymbol(to)}`, disabled: false, action: "swap" };
  }, [
    guestMode,
    wallet,
    to,
    route,
    isStockTradeRestricted,
    isStockSwapDisabled,
    stockTradability,
    stockHasNoPool,
    amount,
    payAmountNum,
    insufficientBalance,
    quoteLoading,
    quoteOut,
    hasLiquidity,
    swapLoading,
    from,
    tradeSafety,
    confirmHighImpact,
    stockBuyKey,
    sellBack.checking,
    needsThinAccept,
  ]);

  // Execute Swap
  const handleSwap = async () => {
    if (buttonState.action === "connect") {
      onRequestConnect?.();
      return;
    }

    if (!route || !to || buttonState.disabled) return;

    // Check risk acknowledgement for stock swaps
    if (isStockInvolved && !compliance.hasAcknowledged) {
      compliance.openModal();
      return;
    }

    // Trigger Swap Preview Modal first
    setShowSwapPreview(true);
  };

  // The summary belongs to one wallet and pair, so switching either one hides it.
  const tradeKey = [wallet?.address, from.kind === "token" ? from.address : from.kind, to?.kind === "token" ? to.address : to?.kind].join("|");

  const handleConfirmSwap = async () => {
    if (!route || !to) return;
    setShowSwapPreview(false);
    setFinished(null);
    const owner = wallet?.address as `0x${string}` | undefined;
    const readBalance = async () => {
      if (!owner) throw new Error("no wallet");
      const pub = createBasePublicClient();
      if (to.kind === "eth") return pub.getBalance({ address: owner });
      return pub.readContract({ address: to.address as `0x${string}`, abi: ERC20_ABI, functionName: "balanceOf", args: [owner] });
    };
    // Not awaited here, so the wallet prompt isn't held up; it resolves long before the swap is mined.
    const balanceBefore: Promise<bigint | null> = readBalance().catch(() => null);
    const trade: FinishedTrade & { key: string } = {
      key: tradeKey,
      paid: sanitizeTokenAmountInput(amount, quoteAmountDecimals) || amount,
      paidSymbol: counterSymbol(from),
      symbol: counterSymbol(to),
      decimals: route.direction === "buy" ? pageDecimals : counterDecimalsOf(to),
      got: null,
      holding: null,
      reading: true,
    };
    const ok = await handleTokenSwap({
      token: route.pageToken.address,
      symbol: route.pageToken.symbol,
      decimals: pageDecimals,
      direction: route.direction,
      amount: sanitizeTokenAmountInput(amount, quoteAmountDecimals) || amount,
      slippageBps: parseSlippageBps(slippage),
      dex,
      referrer,
      counterDecimals: route.counterDecimals,
      payAsset: route.payAsset,
      receiveAsset: route.receiveAsset,
      payToken: route.payToken,
      receiveToken: route.receiveToken,
      floorOut: floorFor(
        shownQuote.current,
        [route.pageToken.address, route.direction, sanitizeTokenAmountInput(amount, quoteAmountDecimals), slippage, dex, route.payAsset, route.receiveAsset, route.payToken, route.receiveToken].join("|")
      ),
    });

    if (ok) {
      setTxSuccessHash("confirmed");
      setFinished(trade);
      void balanceBefore
        .then((before) => readReceived(readBalance, before))
        .then((read) => {
          setFinished((cur) => (cur === trade ? { ...trade, ...read, reading: false } : cur));
          setBalanceTick((t) => t + 1);
        });
      setAmount(defaultFromAmount(from));
      setQuoteOut(null);
      setBalanceTick((t) => t + 1);
      setTimeout(() => setBalanceTick((t) => t + 1), 3000);
      setTimeout(() => setTxSuccessHash(null), 8000);
    }
  };

  /** Sets the ticket up to sell back exactly what the last buy delivered; the user still reviews and confirms. */
  const sellJustBought = (got: bigint, decimals: number) => {
    if (!to) return;
    const sellToken = to;
    const receive = isListedStock(sellToken) ? USDC_PAY : ETH_COUNTER;
    lastBuyPropRef.current = receive;
    lastFromPropRef.current = sellToken;
    setFrom(sellToken);
    setTo(receive);
    setAmount(formatUnits(got, decimals));
    setQuoteOut(null);
    setMinReceive(null);
    setFinished(null);
    setTxSuccessHash(null);
    onBuyTokenChange?.(receive);
    onSellTokenChange?.(sellToken);
  };

  // Invertable Exchange Rate String
  const exchangeRateString = useMemo(() => {
    if (!to || !payAmountNum || !quoteOutNum || payAmountNum <= 0 || quoteOutNum <= 0) return null;
    const fromSym = counterSymbol(from);
    const toSym = counterSymbol(to);

    if (invertRate) {
      const rate = payAmountNum / quoteOutNum;
      return `1 ${toSym} ≈ ${formatTokenAmount(rate, fromDecimals)} ${fromSym}`;
    }
    const rate = quoteOutNum / payAmountNum;
    return `1 ${fromSym} ≈ ${formatTokenAmount(rate, counterDecimalsOf(to))} ${toSym}`;
  }, [to, from, payAmountNum, quoteOutNum, invertRate, fromDecimals]);

  // Price Impact Color Class & Tier
  const priceImpactBadge = useMemo(() => {
    // No quote yet: nothing to show. A quote without an impact figure gets the "unknown" warning.
    if (priceImpactPct == null && !((quoteOutNum ?? 0) > 0)) return null;
    return {
      label: tradeSafety.badgeLabel,
      colorClass:
        tradeSafety.tier === "safe"
          ? "text-emerald-600 dark:text-emerald-400 font-semibold"
          : tradeSafety.tier === "moderate"
            ? "text-amber-600 dark:text-amber-400 font-bold"
            : "text-rose-600 dark:text-rose-400 font-black",
      tier: tradeSafety.tier,
    };
  }, [priceImpactPct, quoteOutNum, tradeSafety]);

  // Slippage validation warning
  const slippageWarning = useMemo(() => {
    const n = parseFloat(slippage);
    if (!Number.isFinite(n)) return null;
    if (n < 0.1) return "Slippage under 0.1% may cause transactions to revert.";
    if (n > 5) return "High slippage tolerance (> 5%) increases frontrunning risk.";
    return null;
  }, [slippage]);

  return (
    <div className="w-full max-w-[560px] mx-auto animate-meridian-rise">
      {/* Swap Card Frame */}
      <div className="relative rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-7 shadow-[0_20px_50px_rgba(0,70,220,0.18)] space-y-4 transition-all">
        {/* Card Header: Swap Title + Slippage & Settings Button */}
        <div className="pulse-surface pulse-solid !bg-[linear-gradient(140deg,#0a63ff,#0035b3_75%)] -mx-4 -mt-4 !mb-4 flex items-center justify-between rounded-b-none rounded-t-[calc(var(--radius-3xl)-1px)] px-4 py-4 shadow-none sm:-mx-7 sm:-mt-7 sm:px-7 sm:py-6">
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="pulse-eyebrow">
              <span className="pulse-status-dot" aria-hidden /> Live quotes · Base mainnet
            </p>
            <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">Swap</h1>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Auto-Refresh Indicator Ring */}
            {hasLiquidity && (
              <button
                type="button"
                onClick={() => executeQuoteFetch(false)}
                disabled={quoteLoading}
                aria-label="Refresh quote"
                className="h-9 w-9 rounded-full border border-white/25 bg-white/15 text-white hover:bg-white/25 flex items-center justify-center transition-all cursor-pointer relative"
                title={`Auto-refreshing in ${countdown}s. Click to refresh now.`}
              >
                <RotateCcw size={13} className={quoteLoading ? "animate-spin" : ""} />
                <span className="absolute -bottom-1 -right-1 text-[8px] font-mono font-bold bg-white text-[#0041CC] px-1 rounded-full">
                  {countdown}s
                </span>
              </button>
            )}
          </div>
        </div>

        {/* 1. SELL BOX */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-4 transition-all focus-within:border-[var(--brand)]/60 focus-within:ring-2 focus-within:ring-[var(--brand)]/10">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--ink-muted)] mb-2">
            <span>You Pay (Sell)</span>
            {wallet && !guestMode && (
              <div className="flex items-center gap-1 font-mono text-[11px]">
                <span>Bal: {formatTokenBalanceDisplay(fromBalance, fromDecimals)}</span>
                {/* A stock sale has its own, larger percent buttons under the amount. */}
                <div className={isListedStock(from) ? "hidden" : "inline-flex items-center gap-0.5 ml-1"}>
                  <button
                    type="button"
                    onClick={() => handleSetPct(0.25)}
                    className="pop-pill px-1.5 py-0.5 rounded text-[11px] bg-[var(--surface)] border border-[var(--border-subtle)] hover:border-[var(--brand)] hover:text-[var(--brand-text)] transition-colors cursor-pointer"
                  >
                    25%
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPct(0.5)}
                    className="pop-pill px-1.5 py-0.5 rounded text-[11px] bg-[var(--surface)] border border-[var(--border-subtle)] hover:border-[var(--brand)] hover:text-[var(--brand-text)] transition-colors cursor-pointer"
                  >
                    50%
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPct(-1)}
                    className="pop-pill px-1.5 py-0.5 rounded text-[11px] bg-[var(--brand-soft)] text-[var(--brand-text)] border border-[var(--brand)]/20 hover:bg-[var(--brand)] hover:text-white transition-colors cursor-pointer font-black"
                  >
                    MAX
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.0"
              className={`w-full min-w-0 bg-transparent font-black font-mono tracking-tight text-[var(--ink)] placeholder:text-[var(--ink-dim)] outline-none tabular-nums ${compact ? "text-2xl max-md:!text-2xl" : "text-3xl max-md:!text-3xl sm:text-4xl"}`}
              aria-label="Sell Amount"
            />

            <button
              type="button"
              onClick={() => setPickerSide("from")}
              className="pop-pill shrink-0 flex items-center gap-2 px-3 py-2 rounded-full bg-[var(--surface)] border border-[var(--border-subtle)] hover:border-[var(--brand)] shadow-xs transition-all cursor-pointer"
            >
              <CounterAvatar counter={from} size={24} />
              <div className="flex items-center gap-1">
                <span className="font-bold text-sm text-[var(--ink)]">{counterSymbol(from)}</span>
                {isVerifiedBaseToken(from) && <VerifiedBadge size={14} />}
              </div>
              <ChevronDown size={14} className="text-[var(--ink-dim)]" />
            </button>
          </div>

          {(from.kind === "eth" || DOLLAR_PEGGED.has(from.symbol.toUpperCase())) && (
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick amounts">
              {(from.kind === "eth" ? QUICK_ETH_AMOUNTS : QUICK_USD_AMOUNTS).map((v) => (
                <button key={v} type="button" aria-pressed={amount === v} onClick={() => setAmount(v)} className={quickChip(amount === v)}>
                  {from.kind === "eth" ? `${v} ETH` : `$${v}`}
                </button>
              ))}
            </div>
          )}

          {isListedStock(from) && wallet && !guestMode && (
            <div className="mt-2 grid grid-cols-3 gap-1.5" role="group" aria-label="Sell part of your holding">
              {([[0.25, "25%"], [0.5, "50%"], [-1, "Max"]] as const).map(([fraction, label]) => (
                <button key={label} type="button" disabled={fromBalance <= 0} onClick={() => handleSetPct(fraction)} className={`${quickChip(false)} min-h-11 disabled:cursor-not-allowed disabled:opacity-50`}>
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="mt-1 flex items-center justify-between text-xs text-[var(--ink-dim)] font-mono">
            <span>{formatUsdSide(payUsd)}</span>
            {from.kind === "token" && from.symbol.endsWith("c") && (
              <span className="text-[11px] text-blue-600 dark:text-blue-400 font-bold">
                Coinbase B20 Equity
                <ShareCount token={from.address as `0x${string}`} tokens={payAmountNum} className="before:content-['_·_']" />
              </span>
            )}
          </div>
        </div>

        {/* FLIP BUTTON */}
        <div className="relative flex justify-center -my-2.5 z-10">
          <motion.button
            type="button"
            onClick={flipPair}
            disabled={!to}
            animate={{ rotate: flipDegree }}
            transition={{ duration: 0.25, ease: "easeInOut" }}
            aria-label="Flip tokens"
            className="pop-pill h-9 w-9 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] text-[var(--ink)] shadow-md hover:bg-[var(--surface-2)] hover:border-[var(--brand)] hover:text-[var(--brand-text)] flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40"
          >
            <ArrowDownUp size={16} />
          </motion.button>
        </div>

        {/* 2. BUY BOX */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-4 transition-all">
          <div className="flex items-center justify-between text-xs font-bold text-[var(--ink-muted)] mb-2">
            <span>You Receive (Buy Estimated)</span>
            {minReceive && hasLiquidity && !quoteLoading && to && (
              <span className="font-mono text-[11px] text-[var(--ink-dim)]">
                Min: {minReceive} {counterSymbol(to)}
              </span>
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="w-full min-w-0">
              {quoteLoading ? (
                <div className="h-8 w-32 bg-[var(--surface-3)] animate-pulse rounded-lg" />
              ) : (
                // Never cut an amount off: a long one gets smaller on phones, and wraps if it must.
                <p className={`break-all font-black font-mono leading-tight tracking-tight text-[var(--ink)] tabular-nums ${(quoteOut?.length ?? 0) > 7 ? (compact ? "text-xl" : "text-xl sm:text-4xl") : compact ? "text-2xl" : "text-3xl sm:text-4xl"}`}>
                  {quoteOut ?? "0.0"}
                </p>
              )}
            </div>

            {loadingBuyMetadata ? (
              <div className="shrink-0 flex items-center gap-2 px-3 py-2 rounded-2xl bg-[var(--surface)] border border-[var(--border-subtle)] shadow-xs animate-pulse">
                <div className="w-6 h-6 rounded-full bg-[var(--surface-3)]" />
                <div className="w-16 h-4 rounded bg-[var(--surface-3)]" />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setPickerSide("to")}
                className={`pop-pill shrink-0 flex items-center gap-2 px-3 py-2 rounded-2xl shadow-xs transition-all cursor-pointer ${
                  to
                    ? "bg-[var(--surface)] border border-[var(--border-subtle)] hover:border-[var(--brand)]"
                    : "bg-[var(--brand)] text-white hover:bg-[var(--brand-dark)]"
                }`}
              >
                {to ? (
                  <>
                    <CounterAvatar counter={to} size={24} />
                    <div className="flex items-center gap-1">
                      <span className="font-bold text-sm text-[var(--ink)]">{counterSymbol(to)}</span>
                      {isVerifiedBaseToken(to) && <VerifiedBadge size={14} />}
                    </div>
                  </>
                ) : (
                  <span className="font-bold text-sm">Select Token</span>
                )}
                <ChevronDown size={14} className={to ? "text-[var(--ink-dim)]" : "text-white/80"} />
              </button>
            )}
          </div>

          <div className="mt-1 flex items-center justify-between text-xs text-[var(--ink-dim)] font-mono">
            <span>
              {quoteLoading ? (
                <span className="flex items-center gap-1">
                  <Loader2 size={11} className="animate-spin text-[var(--brand-text)]" />
                  <span>Calculating price…</span>
                </span>
              ) : (
                formatUsdSide(receiveUsd)
              )}
            </span>
            <div className="flex items-center gap-2">
              {to && to.kind === "token" && to.symbol.endsWith("c") && (
                <span className="text-[11px] text-blue-600 dark:text-blue-400 font-bold">
                  Coinbase B20 Equity{stockTradability?.status === "tradable" ? " · Tradable" : ""}
                  <ShareCount token={to.address as `0x${string}`} tokens={quoteLoading ? 0 : (quoteOutNum ?? 0)} className="before:content-['_·_']" />
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 3. EXCHANGE RATE & ADVANCED ACCORDION */}
        {hasLiquidity && quoteOut && (
          <div className="card-pop rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-3.5 space-y-2.5 text-xs">
            {/* Primary Summary Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--ink)] font-bold">
              <div
                className="flex items-center gap-1.5 hover:text-[var(--brand-text)] transition-colors cursor-pointer"
                onClick={() => setInvertRate((v) => !v)}
                title="Click to invert exchange rate"
              >
                <span className="font-mono">{exchangeRateString}</span>
                <span className="text-[11px] text-[var(--ink-dim)]">⇅</span>
              </div>

              <div className="flex items-center gap-2">
                {priceImpactBadge && (
                  <span className={`text-[11px] ${priceImpactBadge.colorClass}`}>
                    {priceImpactBadge.label}
                  </span>
                )}
                {/* Advanced Accordion Toggle Button */}
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  aria-expanded={showAdvanced}
                  className="pop-pill inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-[var(--surface-2)] border border-[var(--border-subtle)] hover:border-[var(--brand)] text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
                >
                  <Settings2 size={12} />
                  <span>Advanced</span>
                  <span className="text-[11px] text-[var(--brand-text)] font-mono ml-0.5">{slippage}%</span>
                  <ChevronDown
                    size={12}
                    className={`transition-transform duration-200 ml-0.5 ${showAdvanced ? "rotate-180" : ""}`}
                  />
                </button>
              </div>
            </div>

            {/* Advanced Panel: Slippage, DEX Routing Venue, and Execution Breakdown */}
            <AnimatePresence>
              {showAdvanced && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden space-y-3 pt-3 border-t border-[var(--border-subtle)]"
                >
                  {/* Slippage Tolerance Settings */}
                  <div>
                    <div className="flex items-center justify-between text-xs font-bold text-[var(--ink)] mb-1.5">
                      <span>Max price move (slippage)</span>
                      <span className="text-[var(--brand-text)] font-mono">{slippage}%</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {SLIPPAGE_PRESETS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          aria-pressed={slippage === s}
                          onClick={() => setSlippage(s)}
                          className={`pop-pill flex-1 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            slippage === s
                              ? "bg-[var(--brand)] text-white shadow-xs"
                              : "bg-[var(--surface-2)] text-[var(--ink-muted)] hover:text-[var(--ink)] border border-[var(--border-subtle)]"
                          }`}
                        >
                          {s}%
                        </button>
                      ))}
                      <div className="relative flex-1">
                        <input
                          type="text"
                          placeholder="Custom"
                          value={SLIPPAGE_PRESETS.includes(slippage) ? "" : slippage}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^\d.]/g, "");
                            setSlippage(val || "0.5");
                          }}
                          className="w-full py-1 px-2.5 text-center rounded-xl text-xs font-bold border border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--ink)] placeholder:text-[var(--ink-dim)] outline-none focus:border-[var(--brand)]"
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-[var(--ink-dim)] pointer-events-none">
                          %
                        </span>
                      </div>
                    </div>

                    {slippageWarning && (
                      <p className="flex items-center gap-1 mt-1.5 text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                        <AlertTriangle size={12} className="shrink-0" />
                        <span>{slippageWarning}</span>
                      </p>
                    )}
                  </div>

                  {/* DEX Routing Venue Selection */}
                  <div hidden={chosenDex !== undefined}>
                    <p className="text-xs font-bold text-[var(--ink)] mb-1.5">DEX Routing</p>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {ROUTE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDex(opt.id)}
                          className={`pop-pill px-2.5 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                            dex === opt.id
                              ? "bg-[var(--brand)] text-white shadow-xs"
                              : "bg-[var(--surface-2)] text-[var(--ink-muted)] hover:text-[var(--ink)] border border-[var(--border-subtle)]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Execution Breakdown */}
                  <div className="space-y-1.5 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--ink-muted)]">
                    <div className="flex items-center justify-between">
                      <span>Execution Route</span>
                      <span className="font-bold text-[var(--ink)] font-mono">
                        {activeDex ? dexLabel(activeDex) : "Auto Best (Aggregated)"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span>Price Impact</span>
                      <span className={priceImpactBadge?.colorClass ?? "text-[var(--ink)]"}>
                        {priceImpactPct != null ? `${priceImpactPct.toFixed(2)}%` : "—"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span>Minimum Received</span>
                      <span className="font-bold text-[var(--ink)] font-mono">
                        {minReceive ?? quoteOut} {to ? counterSymbol(to) : ""}
                      </span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span>Network Fee (Base Gas)</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-bold font-mono">
                        ~ $0.001 (Sub-cent)
                      </span>
                    </div>

                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Error Message with Retry */}
        {quoteError && hasLiquidity === false && (
          <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 flex items-center justify-between text-xs text-rose-600 dark:text-rose-400">
            <span className="font-semibold">{quoteError}</span>
            <button
              type="button"
              onClick={() => executeQuoteFetch(false)}
              className="inline-flex items-center gap-1 font-bold underline cursor-pointer hover:opacity-80"
            >
              <RotateCcw size={12} />
              <span>Retry</span>
            </button>
          </div>
        )}

        {/* Unverified Token Warning */}
        {((to && !isVerifiedBaseToken(to, { liquidityUsd: to.liquidityUsd }) && to.isUnverified) ||
          (from && !isVerifiedBaseToken(from, { liquidityUsd: from.liquidityUsd }) && from.isUnverified)) && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-700 dark:text-amber-300 font-medium">
            <AlertTriangle size={14} className="text-amber-500 shrink-0" />
            <span>Unverified token · Imported directly from Base on-chain contract</span>
          </div>
        )}

        {/* Regulatory / Eligibility Notice */}
        {((to?.kind === "token" && to.symbol.endsWith("c")) ||
          (from?.kind === "token" && from.symbol.endsWith("c"))) && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-[11px] text-blue-700 dark:text-blue-300 font-medium">
            <div className="flex items-center gap-1.5 min-w-0">
              <ShieldCheck size={14} className="text-blue-500 shrink-0" />
              <span className="truncate">{DEFAULT_STOCK_COMPLIANCE.neutralNotice}</span>
            </div>
            <a
              href={DEFAULT_STOCK_COMPLIANCE.issuerTermsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-bold shrink-0 inline-flex items-center gap-0.5 hover:opacity-80 text-blue-600 dark:text-blue-400"
            >
              <span>Terms</span>
              <ExternalLink size={10} />
            </a>
          </div>
        )}

        {/* Low Liquidity Stock Warning (Warn, Allow) */}
        {stockTradability && stockTradability.status === "low_liquidity" && (
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle size={15} className="text-amber-500 shrink-0" />
              <span>Low on-chain liquidity — higher slippage expected. Trading is enabled.</span>
            </div>
            {stockTradability.suggestedAction?.url && (
              <a
                href={stockTradability.suggestedAction.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-bold underline shrink-0 hover:opacity-80"
              >
                <span>BaseScan</span>
                <ExternalLink size={11} />
              </a>
            )}
          </div>
        )}

        {/* Non-Tradable Stock State Details & Alternative Action */}
        {stockHasNoPool && stockTradability && (
          <div className="p-3 rounded-2xl bg-[var(--surface-2)] border border-[var(--border-subtle)] flex items-center justify-between text-xs gap-3">
            <div className="flex items-center gap-2 text-[var(--ink-muted)]">
              <AlertTriangle size={15} className="text-amber-500 shrink-0" />
              <div className="flex flex-col">
                <span>No DEX liquidity pool deployed on Base yet.</span>
                {stockTradability.suggestedAction?.url && (
                  <a
                    href={stockTradability.suggestedAction.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-[var(--brand-text)] underline hover:opacity-80 inline-flex items-center gap-1"
                  >
                    <span>View token on BaseScan</span>
                    <ExternalLink size={10} />
                  </a>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (typeof window !== "undefined") {
                  window.location.href = "/lend";
                }
              }}
              className="pop-pill px-3 py-1.5 rounded-xl bg-[var(--brand)] text-white text-xs font-bold hover:bg-[var(--brand-dark)] transition-colors shrink-0 cursor-pointer"
            >
              Earn
            </button>
          </div>
        )}

        {listedStock?.kind === "token" && !isStockTradeRestricted && (
          <StockMarketCheck
            key={listedStock.address}
            token={listedStock.address}
            symbol={listedStock.symbol}
            decimals={listedStock.decimals}
            priceUsd={route?.pageToken.address.toLowerCase() === listedStock.address.toLowerCase() ? pageTokenUsd : null}
            showPrices={!pagePricesShown}
          />
        )}

        {stockTradability && stockTradability.status === "restricted" && (
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 space-y-1">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle size={14} className="text-amber-500 shrink-0" />
              <span>Transfers restricted</span>
            </div>
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              {stockTradability.reason}
            </p>
          </div>
        )}

        {/* Compliance Warning for Stock Trades */}
        {isStockTradeRestricted && (
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 space-y-1">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle size={14} className="text-amber-500 shrink-0" />
              <span>{isStockSwapDisabled ? "Stock Swaps Disabled" : "Tokenized stock features are not available in your region"}</span>
            </div>
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              {isStockSwapDisabled
                ? "Tokenized stock swaps are temporarily paused via safety kill switch."
                : "Buying and selling tokenized stocks isn't available in your region. Your tokens stay in your own wallet."}
            </p>
          </div>
        )}

        {stockBuyKey && quoteOut && (
          <SellBackNotice checking={sellBack.checking} spentUsd={spentUsd} backUsd={sellBack.backUsd} lossPct={sellBackLoss} accepted={acceptThin} onAccept={setAcceptThin} />
        )}

        {saleQuoted && route && (
          <SaleCost cost={cost} token={route.pageToken.address} symbol={route.pageToken.symbol} sellQty={payAmountNum} receiveUsd={quoteOutUnits} />
        )}

        {/* Real-time Price Impact Safety Layer (Warn on 5-15%, Block / Require Confirmation on >15%) */}
        {tradeSafety && (tradeSafety.tier === "high" || tradeSafety.tier === "critical") && (
          <div
            className={`p-3.5 rounded-2xl border text-xs space-y-2.5 transition-all ${
              tradeSafety.tier === "critical"
                ? "bg-rose-500/10 border-rose-500/30 text-rose-950 dark:text-rose-200"
                : "bg-amber-500/10 border-amber-500/30 text-amber-950 dark:text-amber-200"
            }`}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle
                size={16}
                className={`shrink-0 mt-0.5 ${
                  tradeSafety.tier === "critical"
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-amber-600 dark:text-amber-400"
                }`}
              />
              <div className="space-y-1 flex-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs">{tradeSafety.title}</span>
                  <span
                    className={`font-mono font-bold text-[11px] px-2 py-0.5 rounded-full border ${tradeSafety.badgeColorClass}`}
                  >
                    {tradeSafety.badgeLabel}
                  </span>
                </div>
                <p className="text-[11px] opacity-90 leading-relaxed">{tradeSafety.message}</p>
                {tradeSafety.suggestion && (
                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    <span className="font-semibold opacity-95">💡 {tradeSafety.suggestion}</span>
                    <a
                      href="/trade?ticket=orders"
                      className="inline-flex items-center gap-0.5 text-[var(--brand-text)] dark:text-blue-400 font-bold underline shrink-0 ml-1 hover:opacity-80 cursor-pointer"
                    >
                      <span>Limit Orders</span>
                      <ExternalLink size={10} />
                    </a>
                  </div>
                )}
              </div>
            </div>

            {tradeSafety.tier === "critical" && (
              <label className="flex items-center gap-2 pt-2 border-t border-rose-500/20 cursor-pointer text-[11px] font-medium select-none">
                <input
                  type="checkbox"
                  checked={confirmHighImpact}
                  onChange={(e) => setConfirmHighImpact(e.target.checked)}
                  className="rounded border-rose-400 text-[var(--brand-text)] focus:ring-[var(--brand)] cursor-pointer"
                />
                <span>I acknowledge high price impact ({tradeSafety.impactPct}%) and accept the risk of loss.</span>
              </label>
            )}
          </div>
        )}

        {/* PRIMARY ACTION BUTTON */}
        <button
          type="button"
          onClick={handleSwap}
          disabled={buttonState.disabled}
          className={`w-full py-3.5 px-5 rounded-2xl text-sm font-black transition-all flex items-center justify-center gap-2 select-none cursor-pointer ${
            buttonState.disabled
              ? "bg-[var(--surface-3)] text-[var(--ink-dim)] border border-[var(--border-subtle)] cursor-not-allowed opacity-75"
              : "bg-[var(--brand)] text-white hover:bg-[var(--brand-dark)] shadow-md shadow-blue-500/25 active:scale-98"
          }`}
        >
          {swapLoading ? (
            <>
              <Loader2 size={16} className="animate-spin text-white" />
              <span>Confirming on Base…</span>
            </>
          ) : txSuccessHash ? (
            <>
              <CheckCircle2 size={16} className="text-white" />
              <span>Swap Completed!</span>
            </>
          ) : (
            <span>{buttonState.label}</span>
          )}
        </button>

        {finished && finished.key === tradeKey && wallet && (
          <TradeSummary
            trade={finished}
            wallet={wallet.address}
            holdingUsd={finished.holding != null && toUsd != null ? Number(formatUnits(finished.holding, finished.decimals)) * toUsd : null}
            onSell={to?.kind === "token" && !DOLLAR_PEGGED.has(to.symbol.toUpperCase()) ? () => sellJustBought(finished.got!, finished.decimals) : undefined}
            onClose={() => setFinished(null)}
            autoInvestToken={to?.kind === "token" && isListedStock(to) && !isListedStock(from) ? to.address : undefined}
          />
        )}

        {/* Card Footer Note */}
        <p className="text-center text-[11px] text-[var(--ink-dim)]">
          Low-Slippage Smart Routing across Uniswap, Aerodrome, Slipstream &amp; 0x · Base Mainnet
        </p>
      </div>

      {/* Token Selector Modal / Bottom Sheet */}
      <TokenSelectorModal
        open={pickerSide !== null}
        onClose={() => setPickerSide(null)}
        onSelect={(c) => {
          if (pickerSide === "from") {
            lastFromPropRef.current = c;
            setFrom(c);
            setAmount(defaultFromAmount(c));
            onSellTokenChange?.(c);
          } else {
            lastBuyPropRef.current = c;
            setTo(c);
            onBuyTokenChange?.(c);
          }
          setPickerSide(null);
        }}
        excludeAddress={
          pickerSide === "from"
            ? to?.kind === "token"
              ? to.address
              : "eth"
            : from.kind === "token"
              ? from.address
              : "eth"
        }
        title={pickerSide === "from" ? "Pay With (Sell)" : "Receive (Buy)"}
        holdings={holdings}
        walletAddress={wallet?.address}
      />

      {/* Stock Risk Acknowledgement Modal */}
      <StockRiskModal
        isOpen={compliance.modalOpen}
        onClose={compliance.closeModal}
        onAcknowledge={compliance.acknowledge}
        issuerTermsUrl={compliance.status.issuerTermsUrl}
      />

      {/* Swap Pre-Flight Preview Modal */}
      {to && (
        <SwapPreviewModal
          isOpen={showSwapPreview}
          onClose={() => setShowSwapPreview(false)}
          onConfirm={() => void handleConfirmSwap()}
          isConfirming={swapLoading}
          from={from}
          to={to}
          payAmount={amount}
          payUsd={payUsd}
          receiveAmount={quoteOut ?? "0.0"}
          receiveUsd={receiveUsd}
          priceImpactPct={priceImpactPct}
          activeDexName={activeDex ? dexLabel(activeDex) : "Auto Best (Aggregated)"}
          isLaunchedToken={isLaunchedToken}
          slippagePct={slippage}
        />
      )}
    </div>
  );
}
