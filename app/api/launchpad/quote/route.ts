import { NextResponse } from "next/server";
import { limitByIp } from "@/lib/api/rate-limit";
import { parseUnits, type Address } from "viem";
import {
  WETH_BASE,
  applySlippage,
  quoteUniswapFeeTier,
  quoteUniswapMultiHop,
} from "@/lib/launchpad/uniswap";
import { USDC_BASE } from "@/lib/launchpad/tokens-base";
import { quoteAerodromeRoute } from "@/lib/launchpad/aerodrome";
import { quoteSlipstreamTickSpacing, quoteSlipstreamV2ViaUsdc } from "@/lib/launchpad/slipstream";
import {
  estimatePriceImpactBps,
  type MarginalProbe,
} from "@/lib/launchpad/price-impact";
import {
  splitGrossAmount,
  LAUNCHPAD_LAUNCHED_FEE_BPS,
  LAUNCHPAD_TRADING_FEE_BPS,
} from "@/lib/launchpad/fees";
import { fetchErc20Decimals } from "@/lib/launchpad/erc20-meta";
import { sanitizeTokenAmountInput } from "@/lib/launchpad/token-amount";
import { quoteLaunchSwap, type LaunchDex } from "@/lib/launchpad/dex";
import {
  fetchZeroXPrice,
  fetchZeroXQuote,
  zeroXConfigured,
} from "@/lib/launchpad/zerox";
import { getLaunchedToken, isAppLaunchedToken } from "@/lib/launchpad/token-store";
import { resolveTokenCreator } from "@/lib/launchpad/resolve-creator";
import { createBasePublicClient } from "@/lib/utils/base-rpc";
import { evaluateAntiSnipe } from "@/lib/launchpad/anti-snipe";
import { ensurePoolOpenBlock } from "@/lib/launchpad/token-protection";
import { feeBreakdownForTier, feeShareLabels } from "@/lib/launchpad/fee-split";
import {
  parseSwapAsset,
  resolveSwapLegs,
} from "@/lib/launchpad/swap-assets";
import { fetchO1TradingQuote } from "@/lib/trading/o1-api";
import { getTokenizedStockByAddress, isActiveStockAddress } from "@/lib/stocks/tokenized-stocks-registry";
import { evaluateRegionCompliance } from "@/src/config/compliance";
import { trustedCountryFromHeaders } from "@/lib/compliance/request-country";

export const dynamic = "force-dynamic";

function parseDex(raw: string | null): LaunchDex {
  if (raw === "uniswap" || raw === "aerodrome" || raw === "slipstream" || raw === "o1" || raw === "auto") {
    return raw;
  }
  return "auto";
}

function isAddressLike(a: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(a);
}

async function tryAggregatorQuote(opts: {
  sellToken: string;
  buyToken: string;
  amountIn: bigint;
  slippageBps: number;
  taker: string | null;
}): Promise<{
  hasLiquidity: boolean;
  amountOut: bigint;
  amountOutMinimum: bigint;
  tx: { to: string; data: string; value: string } | null;
  allowanceSpender: string | null;
} | null> {
  if (!zeroXConfigured()) return null;

  if (opts.taker && isAddressLike(opts.taker)) {
    const quote = await fetchZeroXQuote({
      sellToken: opts.sellToken,
      buyToken: opts.buyToken,
      sellAmount: opts.amountIn,
      slippageBps: opts.slippageBps,
      taker: opts.taker,
    });
    if (!quote.liquidityAvailable || !quote.to || !quote.data) return null;
    return {
      hasLiquidity: true,
      amountOut: quote.buyAmount,
      amountOutMinimum:
        quote.minBuyAmount > BigInt(0)
          ? quote.minBuyAmount
          : applySlippage(quote.buyAmount, opts.slippageBps),
      tx: { to: quote.to, data: quote.data, value: quote.value.toString() },
      allowanceSpender: quote.allowanceSpender,
    };
  }

  const price = await fetchZeroXPrice({
    sellToken: opts.sellToken,
    buyToken: opts.buyToken,
    sellAmount: opts.amountIn,
    slippageBps: opts.slippageBps,
  });
  if (!price.liquidityAvailable) return null;
  return {
    hasLiquidity: true,
    amountOut: price.buyAmount,
    amountOutMinimum:
      price.minBuyAmount > BigInt(0)
        ? price.minBuyAmount
        : applySlippage(price.buyAmount, opts.slippageBps),
    tx: null,
    allowanceSpender: null,
  };
}

export async function GET(req: Request) {
  const limited = await limitByIp(req, "launchpad-quote", 120);
  if (limited) return limited;
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token")?.trim().toLowerCase();
  const direction = searchParams.get("direction") === "sell" ? "sell" : "buy";
  const amount = searchParams.get("amount")?.trim();
  const decimalsRaw = parseInt(searchParams.get("decimals") || "18", 10);
  const decimals = Number.isFinite(decimalsRaw) && decimalsRaw > 0 ? decimalsRaw : 18;
  const slippageBps = parseInt(searchParams.get("slippageBps") || "100", 10);
  const dex = parseDex(searchParams.get("dex"));
  const referrer = searchParams.get("referrer")?.trim().toLowerCase() || null;
  const taker = searchParams.get("taker")?.trim().toLowerCase() || null;
  const payAsset = parseSwapAsset(searchParams.get("payAsset"), "eth");
  const receiveAsset = parseSwapAsset(searchParams.get("receiveAsset"), "eth");
  const payToken = searchParams.get("payToken")?.trim().toLowerCase() || null;
  const receiveToken = searchParams.get("receiveToken")?.trim().toLowerCase() || null;
  const counterDecimalsRaw = parseInt(searchParams.get("counterDecimals") || "18", 10);
  const counterDecimals = Number.isFinite(counterDecimalsRaw) && counterDecimalsRaw > 0 ? counterDecimalsRaw : 18;
  const includeAggregator = searchParams.get("includeAggregator") === "1";

  if (!token || !token.startsWith("0x") || token.length !== 42 || !amount) {
    return NextResponse.json({ error: "Invalid quote params" }, { status: 400 });
  }

  const amountNum = parseFloat(amount);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
  }

  try {
    const tokenAddr = token as Address;
    const isStockAddress = (a: string | null) => Boolean(a && (isActiveStockAddress(a) || getTokenizedStockByAddress(a)));
    const isStock = isStockAddress(tokenAddr);

    // A stock can sit on either side of the swap, so check every token in the request.
    if ([tokenAddr, payToken, receiveToken].some(isStockAddress)) {
      const country = trustedCountryFromHeaders(req.headers);
      const compliance = evaluateRegionCompliance(country, "stocks.swap");

      // A restricted location may not trade stocks at all. A pause stops new buys but still lets people sell.
      if (!compliance.canEnter && (direction === "buy" || compliance.locationBlocked)) {
        return NextResponse.json(
          {
            hasLiquidity: false,
            error: compliance.reason || "Tokenized stock features are not available in your region.",
            isRestricted: true,
            complianceMode: compliance.mode,
            canExit: compliance.canExit,
          },
          { status: 403 }
        );
      }
    }

    const weth = WETH_BASE as Address;
    const [pageDecimals, registered, blockNumber] = await Promise.all([
      fetchErc20Decimals(tokenAddr, decimals),
      getLaunchedToken(token),
      createBasePublicClient().getBlockNumber(),
    ]);
    const currentBlock = Number(blockNumber);

    const antiSnipe = evaluateAntiSnipe({
      currentBlock,
      poolOpenBlock: registered?.poolOpenBlock,
      antiSnipeBlocks: registered?.antiSnipeBlocks,
      launchBlock: registered?.launchBlock,
      direction,
    });

    const legs = resolveSwapLegs({
      pageToken: tokenAddr,
      direction,
      payAsset,
      receiveAsset,
      payToken,
      receiveToken,
      pageDecimals,
      counterDecimals,
    });
    if (!legs) {
      return NextResponse.json(
        { hasLiquidity: false, error: "Invalid pay/receive token configuration" },
        { status: 400 }
      );
    }

    const feeShares = feeShareLabels();
    // A listed stock was never launched here. Searching the factory logs for its "creator" took seconds,
    // and would have charged the launched-token fee on a newly deployed stock.
    const creator =
      (registered?.creator as `0x${string}` | undefined) ??
      (isStock ? null : await resolveTokenCreator(token)) ??
      undefined;

    const isLaunched = isAppLaunchedToken(registered) || Boolean(registered) || Boolean(creator);

    const isCreatorTaker = Boolean(
      taker && creator && taker.toLowerCase() === creator.toLowerCase()
    );
    if (antiSnipe.active && !isCreatorTaker) {
      return NextResponse.json({
        hasLiquidity: false,
        error: antiSnipe.message || "Anti-snipe window active — buys temporarily blocked",
        antiSnipe,
      });
    }

    const cleanAmount = sanitizeTokenAmountInput(amount, legs.amountDecimals);
    if (!cleanAmount || parseFloat(cleanAmount) <= 0) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
    }

    const gross = parseUnits(cleanAmount, legs.amountDecimals);
    if (gross <= BigInt(0)) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
    }
    // Platform fee policy:
    // - Platform-launched tokens: 0.2% (20 bps) fee (split 0.1% creator + 0.1% platform if creator exists)
    // - Other trading tokens & tokenized stocks: 0.1% (10 bps) flat platform fee (0% creator fee)
    const feeBps = isLaunched ? LAUNCHPAD_LAUNCHED_FEE_BPS : LAUNCHPAD_TRADING_FEE_BPS;
    const { net: netAmount, fee: platformFee } = splitGrossAmount(gross, feeBps);

    // Direct DEX swaps execute the net amount after deducting the platform fee
    const amountIn = netAmount;

    // Low slippage execution to benefit users across all Base assets:
    // - Standard trading & tokenized stocks: tight execution, honor user's chosen slippage (min 10 bps / 0.10%)
    // - New platform launches: safe default for initial pool volatility (min 100 bps / 1.0%)
    const effectiveSlippageBps = isLaunched
      ? Math.max(slippageBps, 100)
      : Math.max(slippageBps, 10);

    const hasCreator = Boolean(isLaunched && creator);
    const tier = feeBreakdownForTier(isLaunched);
    const creatorFeeBps = hasCreator ? tier.creatorFeeBps : 0;
    // A launched token with no known creator sends the whole fee to the platform.
    const platformFeeBps = isLaunched && !hasCreator ? tier.totalFeeBps : tier.platformFeeBps;
    const totalFeeBps = tier.totalFeeBps;

    const base = {
      direction,
      payAsset: legs.payAsset,
      receiveAsset: legs.receiveAsset,
      payToken: payAsset === "token" ? payToken : null,
      receiveToken: receiveAsset === "token" ? receiveToken : null,
      amountIn: amountIn.toString(),
      platformFee: platformFee.toString(),
      grossAmount: gross.toString(),
      tokenIn: legs.sellToken,
      tokenOut: legs.buyToken,
      outDecimals: legs.outDecimals,
      creator: hasCreator ? creator : null,
      referrer: isAddressLike(referrer || "") ? referrer : null,
      feeShares: isLaunched ? feeShares : { creator: "0%", platform: tier.platformShareLabel, referrer: "0%" },
      isLaunchedToken: isLaunched,
      defaultSlippageBps: isLaunched ? 150 : 50,
      creatorFeeBps,
      platformFeeBps,
      totalFeeBps,
      antiSnipe,
      aggregatorConfigured: zeroXConfigured(),
    };

    const isUsdcLeg = legs.payAsset === "usdc" || legs.receiveAsset === "usdc";
    // The three sources don't depend on each other, so they are asked at the same time.
    const [directQuote, aggQuote, o1Quote] = await Promise.all([
      legs.canUseDirectDex
        ? quoteLaunchSwap({
            token: tokenAddr,
            direction,
            amountIn,
            slippageBps: effectiveSlippageBps,
            dex,
            quoteToken: isUsdcLeg ? (USDC_BASE as Address) : (WETH_BASE as Address),
            allowUsdcHop: !isUsdcLeg,
            compareViaUsdc: isStock,
          })
        : null,
      tryAggregatorQuote({
        sellToken: legs.sellToken,
        buyToken: legs.buyToken,
        amountIn,
        slippageBps: effectiveSlippageBps,
        taker,
      }),
      fetchO1TradingQuote({
        sellToken: legs.sellToken,
        buyToken: legs.buyToken,
        sellAmount: amountIn,
        slippageBps,
        taker,
      }),
    ]);

    const aggregatorSidecar =
      includeAggregator && aggQuote
        ? {
            aggregatorHasLiquidity: true,
            aggregatorAmountOut: aggQuote.amountOut.toString(),
            aggregatorAmountOutMinimum: aggQuote.amountOutMinimum.toString(),
            o1PriceImprovementBps: o1Quote?.priceImprovementBps,
          }
        : includeAggregator
          ? {
              aggregatorHasLiquidity: false,
              aggregatorAmountOut: "0",
              o1PriceImprovementBps: o1Quote?.priceImprovementBps,
            }
          : {};

    const directPayload = directQuote
      ? {
          uniswapHasLiquidity: directQuote.uniswapHasLiquidity,
          aerodromeHasLiquidity: directQuote.aerodromeHasLiquidity,
          slipstreamHasLiquidity: directQuote.slipstreamHasLiquidity,
          uniswapFeeTier: directQuote.uniswapFeeTier,
          uniswapPath: directQuote.uniswapPath,
          uniswapMultiHop: directQuote.uniswapMultiHop,
          aerodromeStable: directQuote.aerodromeStable,
          aerodromeHops: directQuote.aerodromeHops,
          slipstreamTickSpacing: directQuote.slipstreamTickSpacing,
          slipstreamPath: directQuote.slipstreamPath,
          o1Available: Boolean(o1Quote?.hasLiquidity),
        }
      : {
          uniswapHasLiquidity: false,
          aerodromeHasLiquidity: false,
          slipstreamHasLiquidity: false,
          uniswapPath: undefined,
          uniswapMultiHop: false,
          o1Available: Boolean(o1Quote?.hasLiquidity),
        };

    const pickBest = () => {
      if (dex === "o1" && o1Quote?.hasLiquidity) {
        return {
          kind: "o1" as const,
          out: o1Quote.amountOut,
          min: o1Quote.amountOutMinimum,
          dex: "o1" as const,
          router: o1Quote.routerAddress,
          priceImprovementBps: o1Quote.priceImprovementBps,
          splitRoutes: o1Quote.splitRoutes,
        };
      }

      const directOut =
        directQuote?.hasLiquidity && legs.canUseDirectDex ? directQuote.amountOut : BigInt(0);
      const aggOut = aggQuote?.hasLiquidity ? aggQuote.amountOut : BigInt(0);

      if (dex !== "auto" && legs.canUseDirectDex && directQuote?.hasLiquidity) {
        return {
          kind: "direct" as const,
          out: directQuote.amountOut,
          min: directQuote.amountOutMinimum,
          dex: directQuote.dex,
          router: directQuote.router,
        };
      }

      if (dex === "auto") {
        // Prefer direct DEX when liquidity exists — 0x calldata is fragile in smart wallets.
        const aggMuchBetter =
          aggOut > BigInt(0) &&
          directOut > BigInt(0) &&
          aggOut > (directOut * BigInt(103)) / BigInt(100);

        if (directOut > BigInt(0) && directQuote && !aggMuchBetter) {
          return {
            kind: "direct" as const,
            out: directQuote.amountOut,
            min: directQuote.amountOutMinimum,
            dex: directQuote.dex,
            router: directQuote.router,
          };
        }

        if (aggOut > directOut && aggQuote) {
          return {
            kind: "aggregator" as const,
            out: aggQuote.amountOut,
            min: aggQuote.amountOutMinimum,
            dex: "aggregator" as const,
            router: aggQuote.tx?.to ?? null,
            tx: aggQuote.tx,
            allowanceSpender: aggQuote.allowanceSpender,
          };
        }
        if (directOut > BigInt(0) && directQuote) {
          return {
            kind: "direct" as const,
            out: directQuote.amountOut,
            min: directQuote.amountOutMinimum,
            dex: directQuote.dex,
            router: directQuote.router,
          };
        }
        if (aggQuote?.hasLiquidity) {
          return {
            kind: "aggregator" as const,
            out: aggQuote.amountOut,
            min: aggQuote.amountOutMinimum,
            dex: "aggregator" as const,
            router: aggQuote.tx?.to ?? null,
            tx: aggQuote.tx,
            allowanceSpender: aggQuote.allowanceSpender,
          };
        }
      }

      if (!legs.canUseDirectDex && aggQuote?.hasLiquidity) {
        return {
          kind: "aggregator" as const,
          out: aggQuote.amountOut,
          min: aggQuote.amountOutMinimum,
          dex: "aggregator" as const,
          router: aggQuote.tx?.to ?? null,
          tx: aggQuote.tx,
          allowanceSpender: aggQuote.allowanceSpender,
        };
      }

      return null;
    };

    /**
     * Re-quotes the winning route with a sliver of the order so impact can be
     * measured against the pool being traded rather than an external price
     * feed. Reuses the already-chosen fee tier / tick spacing / pool type, so
     * it costs exactly one extra call.
     *
     * Only direct venues can be probed: the aggregator re-plans its route per
     * request, so a small probe and the real order are frequently priced on
     * different paths. Measured that way, "impact" came out *falling* as the
     * order grew — an artifact of route switching, not depth — so aggregator
     * routes report no impact rather than a confident wrong number.
     */
    const probeForRoute = (
      route: NonNullable<ReturnType<typeof pickBest>>
    ): MarginalProbe | null => {
      if (route.kind === "aggregator") return null;

      const isUsdcLeg = legs.payAsset === "usdc" || legs.receiveAsset === "usdc";
      const quoteAsset = isUsdcLeg ? (USDC_BASE as Address) : weth;
      const dirIn = direction === "buy" ? quoteAsset : tokenAddr;
      const dirOut = direction === "buy" ? tokenAddr : quoteAsset;

      if (route.dex === "uniswap" && directQuote?.uniswapPath) {
        return async (probeIn) =>
          (await quoteUniswapMultiHop({ tokenIn: dirIn, intermediateToken: USDC_BASE as Address, tokenOut: dirOut, amountIn: probeIn })).amountOut;
      }
      if (route.dex === "slipstream" && directQuote?.slipstreamPath) {
        return async (probeIn) => (await quoteSlipstreamV2ViaUsdc(dirIn, dirOut, probeIn)).amountOut;
      }
      if (route.dex === "uniswap" && directQuote?.uniswapFeeTier) {
        const fee = directQuote.uniswapFeeTier;
        return (probeIn) => quoteUniswapFeeTier(dirIn, dirOut, probeIn, fee);
      }
      if (route.dex === "aerodrome") {
        const stable = directQuote?.aerodromeStable ?? false;
        return async (probeIn) =>
          (await quoteAerodromeRoute(dirIn, dirOut, probeIn, stable)).amountOut;
      }
      if (route.dex === "slipstream" && directQuote?.slipstreamTickSpacing) {
        const spacing = directQuote.slipstreamTickSpacing;
        return (probeIn) =>
          quoteSlipstreamTickSpacing(dirIn, dirOut, probeIn, spacing);
      }
      return null;
    };

    const best = pickBest();
    if (best && best.out > BigInt(0)) {
      if (registered && !registered.poolOpenBlock) {
        await ensurePoolOpenBlock(token, currentBlock);
      }

      const probe = probeForRoute(best);
      const priceImpactBps = probe
        ? await estimatePriceImpactBps({
            amountIn,
            amountOut: best.out,
            probe,
          })
        : null;

      if (best.kind === "aggregator") {
        return NextResponse.json({
          ...base,
          ...directPayload,
          ...aggregatorSidecar,
          dex: "aggregator",
          router: best.router,
          amountOut: best.out.toString(),
          amountOutMinimum: best.min.toString(),
          hasLiquidity: true,
          priceImpactBps,
          aggregator: true,
          tx: best.tx ?? null,
          allowanceSpender: best.allowanceSpender ?? null,
        });
      }
      if (best.kind === "o1") {
        return NextResponse.json({
          ...base,
          ...directPayload,
          ...aggregatorSidecar,
          dex: "o1",
          router: best.router,
          amountOut: best.out.toString(),
          amountOutMinimum: best.min.toString(),
          hasLiquidity: true,
          priceImpactBps,
          o1SmartRoute: true,
          priceImprovementBps: best.priceImprovementBps,
          splitRoutes: best.splitRoutes,
        });
      }
      return NextResponse.json({
        ...base,
        ...directPayload,
        ...aggregatorSidecar,
        dex: best.dex,
        router: best.router,
        amountOut: best.out.toString(),
        amountOutMinimum: best.min.toString(),
        hasLiquidity: true,
        priceImpactBps,
      });
    }

    if (includeAggregator) {
      return NextResponse.json({
        ...base,
        ...directPayload,
        ...aggregatorSidecar,
        dex: directQuote?.dex ?? "uniswap",
        router: directQuote?.router ?? weth,
        amountOut: "0",
        amountOutMinimum: "0",
        hasLiquidity: false,
      });
    }

    return NextResponse.json({
      ...base,
      ...directPayload,
      dex: directQuote?.dex ?? "uniswap",
      router: directQuote?.router ?? weth,
      amountOut: "0",
      amountOutMinimum: "0",
      hasLiquidity: false,
      aggregatorConfigured: zeroXConfigured(),
    });
  } catch (err) {
    console.error("[launchpad/quote]", err);
    const msg =
      err instanceof Error && err.message.includes("Number")
        ? "Invalid amount format"
        : "Quote failed — no route on Aerodrome, Uniswap, or Slipstream";
    return NextResponse.json({
      hasLiquidity: false,
      error: msg,
    });
  }
}
