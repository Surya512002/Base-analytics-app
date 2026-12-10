import { useState, useCallback, useEffect, type Dispatch, type SetStateAction } from "react";
import type { WalletData, ConnectionType } from "@/lib/types/wallet";
import type { SeedDex } from "@/lib/launchpad/seed-liquidity";
import type { LaunchTokenType } from "@/lib/launchpad/types";
import type { LaunchDex } from "@/lib/launchpad/dex";
import { USDC_BASE, USDC_DECIMALS, type SwapAsset } from "@/lib/launchpad/tokens-base";
import {
  buildB20Call,
  buildContractCall,
  buildExternalSwapCall,
  buildNativeTransferCall,
  fitStockGasToTxCap,
  withStockGasHint,
  withStockGasPad,
  TOO_BIG_FOR_ONE_TX,
} from "@/lib/utils/tx";
import {
  resolveActiveConnType,
  persistConnType,
} from "@/lib/utils/wallet-connection";
import { sendAppTransactions, walletBatchesCalls, walletGetsSponsor } from "@/lib/utils/send-app-tx";
import { wrapSwapBatchForBrowserWallet } from "@/lib/swap/zap-batch";
import { preflightB20Launch, simulateB20Create } from "@/lib/b20/preflight";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import { splitGrossAmount } from "@/lib/launchpad/fees";
import { getPlatformFeeBps } from "@/lib/constants/launchpad";
import { splitPlatformFee } from "@/lib/launchpad/fee-split";
import { splitInviteFee, validInviter } from "@/lib/referral/stock-invite";
import { reportInvitePaid, resolveInviter } from "@/lib/utils/referral";
import { txErrorText } from "@/lib/utils/tx-error-text";
import { getTokenizedStockByAddress } from "@/lib/stocks/tokenized-stocks-registry";
import {
  encodeCreateB20Calldata,
  encodeB20ApproveCalldata,
  mergeMintAllocations,
  predictB20Address,
  encodeErc20TransferCalldata,
  type MintAllocation,
} from "@/lib/b20/encode";
import { fetchErc20Decimals } from "@/lib/launchpad/erc20-meta";
import {
  extractB20TokenFromReceipt,
  isInvalidLaunchTokenAddress,
} from "@/lib/b20/launch-receipt";
import {
  encodeExactInputSingle,
  encodeExactInputSingleToEth,
  encodeExactInputMultiHop,
  encodeExactInputMultiHopToEth,
  encodeWethWithdrawCalldata,
  SWAP_ROUTER_02,
  WETH_BASE,
} from "@/lib/launchpad/uniswap";
import { isTrustedSwapTarget, routerHasCode } from "@/lib/launchpad/router-guard";
import {
  encodeAerodromeBuy,
  encodeAerodromeSell,
  encodeAerodromeTokensForTokens,
  AERODROME_ROUTER,
} from "@/lib/launchpad/aerodrome";
import {
  encodeSlipstreamBuy,
  encodeSlipstreamSell,
  encodeSlipstreamExactInput, encodeSlipstreamPathSwap, encodeSlipstreamPathSwapToEth,
} from "@/lib/launchpad/slipstream";
import { dexLabel } from "@/lib/launchpad/dex";
import {
  buildSeedLiquidityCalls,
  computeLiquiditySeedAmounts,
  seedDexLabel,
} from "@/lib/launchpad/seed-liquidity";
import {
  registerLaunchedToken,
  fetchSwapQuote,
  fetchB20ActivationStatus,
} from "@/lib/api/launchpad-client";
import {
  createBasePublicClient,
  createPublicOnlyBaseClient,
  isRpcInfrastructureError,
  withRpcRetry,
} from "@/lib/utils/base-rpc";
import { bumpWeeklyTxKey } from "@/lib/utils/wallet-session";
import {
  recordConfirmedInAppAction,
  recordInAppTransaction,
} from "@/lib/utils/daily-points";
import { BASE_RPC } from "@/lib/constants/env";
import { ERC20_ABI } from "@/lib/constants/contracts";
import { B20_FACTORY_ADDRESS } from "@/lib/b20/constants";
import { parseUnits, parseEther } from "viem";
import { belowFloor } from "@/lib/swap/price-guard";
import { buildBasketCalls, encodeTokenBuy } from "@/lib/swap/basket-buy";
import { fetchBasketQuote, fetchSellQuote } from "@/lib/swap/basket-quote";
import { allowanceKey, buildBasketSellCalls, sellSteps, type SellInto } from "@/lib/swap/basket-sell";

/** Below this the wallet can't pay a swap's network fee on Base (a smart-wallet sale costs ~0.000002-0.000007 ETH). */
export const MIN_GAS_ETH_WEI = BigInt(5_000_000_000_000); // 0.000005 ETH, about 1-2 cents

export const lacksGasEth = (ethWei: bigint) => ethWei < MIN_GAS_ETH_WEI;

/**
 * A USDC buy of a listed stock from a wallet the app's gas sponsor serves: the sponsor pays the network fee,
 * so the wallet needs no ETH. Its calls touch only USDC (approve, fee) and a trusted swap router, which is
 * what the sponsor allowlist covers. If the sponsor still refuses, the send falls back to the wallet paying.
 */
export const sponsoredStockBuy = (o: { direction: "buy" | "sell"; payAsset: SwapAsset; isStock: boolean; walletSponsored: boolean }) =>
  o.direction === "buy" && o.payAsset === "usdc" && o.isStock && o.walletSponsored;

export function pushFeeSplitCalls(
  calls: ReturnType<typeof buildContractCall>[],
  fee: bigint,
  opts: {
    native: boolean;
    token: `0x${string}`;
    creator?: `0x${string}` | null;
    referrer?: `0x${string}` | null;
    referrerBoostBps?: number;
    /** Skip fee transfers back to the payer (avoids a useless self-send popup). */
    payer?: `0x${string}`;
    /** Stock trades only: whoever invited the trader gets STOCK_INVITE_SHARE_BPS of the fee. */
    inviter?: string | null;
  }
) {
  if (fee <= BigInt(0)) return;

  const skipSelf = (to: string) =>
    Boolean(opts.payer && to.toLowerCase() === opts.payer.toLowerCase());

  const inviter = opts.creator ? null : validInviter(opts.inviter, opts.payer);
  if (inviter && !skipSelf(LAUNCHPAD_TREASURY)) {
    const split = splitInviteFee(fee);
    for (const [to, amount] of [[LAUNCHPAD_TREASURY, split.treasury], [inviter, split.inviter]] as const) {
      if (amount <= BigInt(0)) continue;
      calls.push(
        opts.native
          ? buildNativeTransferCall(to, amount)
          : buildContractCall(opts.token, encodeErc20TransferCalldata(to, amount))
      );
    }
    return;
  }

  if (!opts.creator) {
    if (opts.native) {
      if (!skipSelf(LAUNCHPAD_TREASURY)) {
        calls.push(buildNativeTransferCall(LAUNCHPAD_TREASURY, fee));
      }
    } else {
      calls.push(
        buildContractCall(opts.token, encodeErc20TransferCalldata(LAUNCHPAD_TREASURY, fee))
      );
    }
    return;
  }

  const split = splitPlatformFee(fee, {
    creator: opts.creator,
    referrer: opts.referrer ?? null,
    referrerBoostBps: opts.referrerBoostBps,
  });
  for (const t of split.transfers) {
    if (skipSelf(t.to)) continue;
    if (opts.native) {
      calls.push(buildNativeTransferCall(t.to, t.amount));
    } else {
      calls.push(buildContractCall(opts.token, encodeErc20TransferCalldata(t.to, t.amount)));
    }
  }
}

export interface UseAppTransactionsOptions {
  wallet: WalletData | null;
  connType: ConnectionType | null;
  setConnType: Dispatch<SetStateAction<ConnectionType | null>>;
  showToast: (msg: string, hash: string) => void;
  setPointsRevision: Dispatch<SetStateAction<number>>;
  setTxKeys: Dispatch<SetStateAction<Record<string, number>>>;
  setSponsored?: Dispatch<SetStateAction<number>>;
  siweAuthenticated?: boolean;
  siweSignIn?: () => Promise<{ ok: boolean; error?: string }>;
}

export function useAppTransactions({
  wallet,
  connType,
  setConnType,
  showToast,
  setPointsRevision,
  setTxKeys,
  setSponsored,
  siweAuthenticated,
  siweSignIn,
}: UseAppTransactionsOptions) {
  const [launchLoading, setLaunchLoading] = useState(false);
  const [swapLoading, setSwapLoading] = useState(false);
  const [b20Activated, setB20Activated] = useState<boolean | null>(null);

  useEffect(() => {
    void fetchB20ActivationStatus().then(setB20Activated);
  }, []);

  const handleLaunchB20 = useCallback(
    async (args: {
      name: string;
      symbol: string;
      decimals: number;
      supplyCap: string;
      salt: `0x${string}`;
      imageUrl?: string;
      description?: string;
      website?: string;
      twitter?: string;
      telegram?: string;
      discord?: string;
      metadataEditable?: boolean;
      /** Vanity grind preview — fallback if RPC address prediction fails */
      predictedAddress?: string;
      mints: MintAllocation[];
      poolSeedPct?: number;
      quoteToken?: string;
      startPriceUsd?: string;
      launchPreset?: string;
      vestingSchedule?: Array<{
        address: string;
        pct: number;
        cliffMonths: number;
        vestMonths: number;
      }>;
      antiSnipeBlocks?: number;
      seedLiquidityEth?: string;
      autoSeedLiquidity?: boolean;
      seedDex?: SeedDex;
      ethUsd?: number;
      tokenType?: LaunchTokenType;
      quoteAsset?: string;
      quoteAssetAddress?: string;
      quoteAssetSymbol?: string;
      liquidityLocked?: boolean;
      lockerAddress?: string;
    }): Promise<{
      ok: boolean;
      address?: string;
      symbol?: string;
      name?: string;
      imageUrl?: string;
      txHash?: string;
    }> => {
      if (!wallet) return { ok: false };

      setLaunchLoading(true);
      try {
        // Catalog registration requires SIWE — sign in before launch so fees bind to creator.
        if (!siweAuthenticated && siweSignIn) {
          const signed = await siweSignIn();
          if (!signed.ok) {
            showToast(
              signed.error === "Sign-in cancelled"
                ? "Sign in required to launch and claim creator fees"
                : signed.error || "Sign in required to launch",
              ""
            );
            return { ok: false };
          }
        }

        const activated = await fetchB20ActivationStatus();
        setB20Activated(activated);
        if (!activated) {
          showToast("B20 is not activated on Base mainnet yet", "");
          return { ok: false };
        }

        const activeConn = await resolveActiveConnType(connType, wallet.address);
        if (activeConn && activeConn !== connType) {
          setConnType(activeConn);
          persistConnType(activeConn);
        }
        if (!activeConn) {
          showToast("❌ Reconnect wallet to launch", "");
          return { ok: false };
        }

        const creator = wallet.address as `0x${string}`;

        let seedEthWei = BigInt(0);
        if (
          args.autoSeedLiquidity !== false &&
          args.seedLiquidityEth &&
          args.startPriceUsd
        ) {
          try {
            seedEthWei = parseEther(args.seedLiquidityEth);
          } catch {
            seedEthWei = BigInt(0);
          }
        }

        const preflight = await preflightB20Launch(creator, { seedEthWei });
        if (!preflight.hasMinGas) {
          const bal = Number(preflight.balanceEth);
          showToast(
            `Need ≥${preflight.minEth} ETH on Base (gas${seedEthWei > BigInt(0) ? " + liquidity seed" : ""}). Balance: ${bal.toFixed(6)} ETH`,
            ""
          );
          return { ok: false };
        }

        const supplyCap = parseUnits(args.supplyCap, args.decimals);
        const mergedMints = mergeMintAllocations(args.mints);
        const mintTotal = mergedMints.reduce((s, m) => s + m.amount, BigInt(0));
        if (mintTotal > supplyCap) {
          showToast("Allocations exceed fixed 1B supply", "");
          return { ok: false };
        }

        const salt = args.salt;

        let tokenAddr: `0x${string}` =
          (await predictB20Address(creator, salt)) ??
          (args.predictedAddress?.startsWith("0x")
            ? (args.predictedAddress as `0x${string}`)
            : (`0xB2000000000000000000000000000000000000` as `0x${string}`));

        const createData = encodeCreateB20Calldata({
          name: args.name,
          symbol: args.symbol,
          creator,
          decimals: args.decimals,
          supplyCap,
          salt,
          adminless: true,
          metadataEditable: args.metadataEditable,
          description: args.description,
          website: args.website,
          twitter: args.twitter,
          telegram: args.telegram,
          discord: args.discord,
          mints: mergedMints,
        });

        const createCall = buildB20Call(B20_FACTORY_ADDRESS, createData);

        const simulation = await simulateB20Create(creator, createData);
        if (!simulation.ok) {
          showToast(simulation.reason, "");
          return { ok: false };
        }

        const hash = await sendAppTransactions(activeConn, wallet.address, [createCall]);

        let launchBlock: number | undefined;
        let receipt: import("viem").TransactionReceipt | null = null;
        try {
          const pub = createPublicOnlyBaseClient();
          receipt = await withRpcRetry(() =>
            pub.getTransactionReceipt({ hash: hash as `0x${string}` })
          );
          if (!receipt || receipt.status !== "success") {
            throw new Error(
              "Token launch reverted — check allocations and retry with a new salt"
            );
          }
          launchBlock = Number(receipt.blockNumber);
          const fromEvent = extractB20TokenFromReceipt(receipt);
          if (fromEvent) {
            tokenAddr = fromEvent;
          } else if (isInvalidLaunchTokenAddress(tokenAddr)) {
            const retryPredict = await predictB20Address(creator, salt);
            if (retryPredict && !isInvalidLaunchTokenAddress(retryPredict)) {
              tokenAddr = retryPredict;
            }
          }
        } catch (receiptErr) {
          if (isRpcInfrastructureError(receiptErr)) {
            console.warn("[launch] receipt fetch skipped (RPC error)", receiptErr);
          } else {
            const msg =
              receiptErr instanceof Error ? receiptErr.message : "Launch not confirmed on Base";
            throw new Error(msg);
          }
        }

        if (isInvalidLaunchTokenAddress(tokenAddr)) {
          showToast(
            "Token may be live — paste the 0xB20… address from BaseScan to register",
            hash
          );
          return {
            ok: true,
            address: undefined,
            symbol: args.symbol,
            name: args.name,
            imageUrl: args.imageUrl,
            txHash: hash,
          };
        }

        const antiBlocks = args.antiSnipeBlocks ?? 8;
        const saved = await registerLaunchedToken({
          address: tokenAddr,
          name: args.name,
          symbol: args.symbol,
          decimals: args.decimals,
          creator: wallet.address,
          txHash: hash,
          imageUrl: args.imageUrl,
          description: args.description,
          website: args.website,
          twitter: args.twitter,
          telegram: args.telegram,
          discord: args.discord,
          supplyCap: args.supplyCap,
          launchPreset: args.launchPreset,
          vestingSchedule: args.vestingSchedule,
          launchBlock,
          antiSnipeBlocks: antiBlocks,
          poolOpenBlock: launchBlock ?? undefined,
          startPriceUsd: args.startPriceUsd,
          source: "launched",
          tokenType: args.tokenType,
          quoteAsset: args.quoteAsset,
          quoteAssetAddress: args.quoteAssetAddress,
          quoteAssetSymbol: args.quoteAssetSymbol,
          liquidityLocked: args.liquidityLocked,
          lockerAddress: args.lockerAddress,
        });
        if (!saved) {
          showToast(
            "Token is live on Base — app catalog save failed; paste your address to trade",
            hash
          );
        }

        if (
          args.autoSeedLiquidity !== false &&
          args.seedLiquidityEth &&
          args.startPriceUsd
        ) {
          const seed = computeLiquiditySeedAmounts({
            seedEth: args.seedLiquidityEth,
            startPriceUsd: args.startPriceUsd,
            ethUsd: args.ethUsd ?? 0, // 0 skips seeding
            decimals: args.decimals,
          });
          if (seed) {
            try {
              const seedCalls = buildSeedLiquidityCalls({
                token: tokenAddr,
                creator,
                tokenAmount: seed.tokenWei,
                ethAmount: seed.ethWei,
                dex: args.seedDex ?? "aerodrome",
                newPool: true,
              });
              await sendAppTransactions(activeConn, wallet.address, seedCalls);
              showToast(
                `💧 Liquidity seeded on ${seedDexLabel(args.seedDex ?? "aerodrome")} — ${args.symbol} is tradable in-app`,
                ""
              );
            } catch (seedErr) {
              const seedMsg =
                seedErr instanceof Error ? seedErr.message.split("\n")[0] : "LP seed failed";
              showToast(
                `Token live — add liquidity manually to enable swaps (${seedMsg}). If approve failed first, retry seed from the token page.`,
                ""
              );
            }
          }
        }

        const nextKeys = bumpWeeklyTxKey(wallet.address, "launch");
        setTxKeys((k) => ({ ...k, ...nextKeys }));
        const { credited, hitCap } = recordConfirmedInAppAction(
          wallet.address,
          "launch",
          nextKeys.launch ?? 0
        );
        setPointsRevision((n) => n + 1);
        if (hitCap && credited === 0) {
          showToast(`${args.symbol} launched — daily point cap reached`, hash);
        } else if (credited > 0) {
          showToast(`🚀 ${args.symbol} launched · +${credited} pts`, hash);
        } else {
          showToast(`🚀 ${args.symbol} launched on Base`, hash);
        }
        return {
          ok: true,
          address: tokenAddr,
          symbol: args.symbol,
          name: args.name,
          imageUrl: args.imageUrl,
          txHash: hash,
        };
      } catch (e) {
        const msg =
          e instanceof Error ? e.message.split("\n")[0] : "Launch failed";
        const friendly =
          isRpcInfrastructureError(e) ||
          /rpc request failed|fetch failed|429|capacity|rate limit/i.test(msg)
            ? "Base RPC is busy — if you approved the tx, check BaseScan in 30s or retry"
            : msg.includes("Number") || msg.includes("underflow") || msg.includes("overflow")
            ? "Invalid supply or mint amount"
            : msg.includes("TokenAlreadyExists")
              ? "Token already exists — change name/symbol and retry"
              : msg.includes("FeatureNotActivated")
                ? "B20 is not activated on Base mainnet yet"
                : msg;
        if (!friendly.toLowerCase().includes("reject")) {
          showToast(`❌ ${friendly}`, "");
        }
        return { ok: false };
      } finally {
        setLaunchLoading(false);
      }
    },
    [connType, setConnType, showToast, wallet, siweAuthenticated, siweSignIn, setPointsRevision, setTxKeys]
  );

  const handleTokenSwap = useCallback(
    async (args: {
      token: string;
      symbol: string;
      decimals: number;
      direction: "buy" | "sell";
      amount: string;
      slippageBps: number;
      dex?: LaunchDex;
      referrer?: string | null;
      payAsset?: SwapAsset;
      receiveAsset?: SwapAsset;
      payToken?: string | null;
      receiveToken?: string | null;
      counterDecimals?: number;
      /** Least output (base units) the person agreed to; a fresh quote under it is not sent. */
      floorOut?: bigint;
      floorMessage?: string;
    }): Promise<boolean> => {
      if (!wallet) return false;

      const payAsset = args.payAsset ?? "eth";
      const receiveAsset = args.receiveAsset ?? "eth";
      const payDecimals =
        payAsset === "usdc"
          ? USDC_DECIMALS
          : payAsset === "token"
            ? (args.counterDecimals ?? 18)
            : 18;

      setSwapLoading(true);
      try {
        const tokenAddr = args.token as `0x${string}`;
        const tokenDecimals =
          args.direction === "sell" || payAsset === "token"
            ? await fetchErc20Decimals(tokenAddr, args.decimals)
            : args.decimals;

        const quote = await fetchSwapQuote({
          token: args.token,
          direction: args.direction,
          amount: args.amount,
          decimals: tokenDecimals,
          slippageBps: args.slippageBps,
          dex: args.dex ?? "auto",
          referrer: args.referrer ?? null,
          taker: wallet.address,
          payAsset,
          receiveAsset,
          payToken: args.payToken,
          receiveToken: args.receiveToken,
          counterDecimals: args.counterDecimals,
        });

        if (!quote.hasLiquidity) {
          showToast(
            quote.error ||
              quote.antiSnipe?.message ||
              "No swap route found — trade on Aerodrome or add a WETH pool",
            ""
          );
          return false;
        }

        if (args.floorOut !== undefined && belowFloor(quote.amountOut, args.floorOut)) {
          showToast(`❌ ${args.floorMessage ?? "The price moved more than your slippage allows, so nothing was sent. Check the new quote and try again."}`, "");
          return false;
        }

        const activeConn = await resolveActiveConnType(connType, wallet.address);
        if (activeConn && activeConn !== connType) {
          setConnType(activeConn);
          persistConnType(activeConn);
        }
        if (!activeConn) {
          showToast("❌ Reconnect wallet to swap", "");
          return false;
        }

        const token = args.token as `0x${string}`;
        const recipient = wallet.address as `0x${string}`;
        const swapDex = quote.dex ?? "uniswap";
        const isAggregator = swapDex === "aggregator";
        const router = (quote.router ??
          (swapDex === "aerodrome" ? AERODROME_ROUTER : SWAP_ROUTER_02)) as `0x${string}`;
        const weth = WETH_BASE as `0x${string}`;
        const minOut = BigInt(quote.amountOutMinimum);
        const uniFee = quote.uniswapFeeTier ?? 3000;
        const uniPath = quote.uniswapPath as `0x${string}` | undefined;
        const aeroStable = quote.aerodromeStable ?? false;
        const aeroHops = quote.aerodromeHops?.map((h) => ({
          from: h.from as `0x${string}`,
          to: h.to as `0x${string}`,
          stable: h.stable,
        }));
        const slipTick = quote.slipstreamTickSpacing ?? 200;
        const slipPath = quote.slipstreamPath as `0x${string}` | undefined;
        const creator = quote.creator as `0x${string}` | undefined;
        const referrer = (quote.referrer || args.referrer) as `0x${string}` | null;

        if (isAggregator && (!quote.tx?.to || !quote.tx.data)) {
          showToast("Aggregator route unavailable — try again", "");
          return false;
        }

        // Every address the wallet will approve or call must be a known router.
        const swapTargets = isAggregator
          ? [quote.tx?.to, quote.allowanceSpender ?? quote.tx?.to]
          : [router];
        if (!swapTargets.every(isTrustedSwapTarget)) {
          showToast("❌ Unrecognised swap contract — swap blocked for your safety", "");
          return false;
        }

        if (!(await routerHasCode(router))) {
          showToast("❌ Router unavailable on Base — try another route", "");
          return false;
        }

        const referrerBoostBps = 0;
        // Whoever invited this trader (first ?ref= link they opened) earns part of the fee on stock trades.
        const inviter = !quote.isLaunchedToken && getTokenizedStockByAddress(token) ? await resolveInviter(recipient) : null;
        const calls = [];
        const payIsNative = payAsset === "eth";
        const isLaunched = Boolean(quote.isLaunchedToken);
        const feeBps = getPlatformFeeBps(isLaunched);
        const grossAmount = parseUnits(
          args.amount,
          args.direction === "buy" ? payDecimals : tokenDecimals
        );
        const { net: netAmount, fee } = splitGrossAmount(grossAmount, feeBps);
        const swapFee = fee;
        const buySwapAmount = isAggregator ? grossAmount : netAmount;
        const swapFeeAsset: "eth" | "usdc" | "token" =
          args.direction === "buy"
            ? (payAsset === "usdc" ? "usdc" : payAsset === "eth" ? "eth" : "token")
            : "token";

        if (grossAmount <= BigInt(0)) {
          showToast("Invalid swap amount", "");
          return false;
        }

        if (args.direction === "buy") {
          const payTokenAddr = (
            payAsset === "usdc"
              ? USDC_BASE
              : payAsset === "token" && args.payToken
                ? args.payToken
                : token
          ) as `0x${string}`;
          const spender = (
            isAggregator ? quote.allowanceSpender ?? quote.tx?.to : router
          ) as `0x${string}` | undefined;

          if (!payIsNative && BASE_RPC && spender) {
            const pub = createBasePublicClient();
            const allowance = await pub.readContract({
              address: payTokenAddr,
              abi: ERC20_ABI,
              functionName: "allowance",
              args: [recipient, spender],
            });
            // Exactly what the swap pulls: the gross for the aggregator (its fee is inside the
            // quote), the net for router paths (the fee is a separate transfer).
            if (allowance < buySwapAmount) {
              calls.push(
                buildContractCall(
                  payTokenAddr,
                  encodeB20ApproveCalldata(spender, buySwapAmount)
                )
              );
            }
          }

          if (isAggregator && quote.tx) {
            calls.push(
              buildExternalSwapCall(
                quote.tx.to as `0x${string}`,
                quote.tx.data as `0x${string}`,
                BigInt(quote.tx.value || "0")
              )
            );
          } else if (!isAggregator) {
            const swapData = !payIsNative
              ? encodeTokenBuy(quote, { tokenIn: payTokenAddr, tokenOut: token, recipient, amountIn: buySwapAmount })
              : swapDex === "aerodrome"
                ? encodeAerodromeBuy({ tokenOut: token, recipient, amountOutMinimum: minOut, stable: aeroStable, hops: aeroHops })
                : swapDex === "slipstream" && slipPath
                  ? encodeSlipstreamPathSwap({ path: slipPath, recipient, amountIn: buySwapAmount, amountOutMinimum: minOut })
                : swapDex === "slipstream"
                  ? encodeSlipstreamBuy({ tokenOut: token, recipient, amountIn: buySwapAmount, amountOutMinimum: minOut, tickSpacing: slipTick })
                  : uniPath
                    ? encodeExactInputMultiHop({ path: uniPath, recipient, amountIn: buySwapAmount, amountOutMinimum: minOut })
                    : encodeExactInputSingle({ tokenIn: weth, tokenOut: token, recipient, amountIn: buySwapAmount, amountOutMinimum: minOut, fee: uniFee });
            const swapCall = buildContractCall(router, swapData, payIsNative ? buySwapAmount : BigInt(0));
            // Paid in ETH with the user named as recipient, so it may share one Multicall3 tx with the ETH fees.
            calls.push(payIsNative ? { ...swapCall, anyCaller: true } : swapCall);
            if (!isAggregator && swapFee > BigInt(0)) {
              pushFeeSplitCalls(calls, swapFee, {
                native: payIsNative,
                token: payIsNative ? token : payTokenAddr,
                creator: isLaunched ? creator : null,
                referrer,
                referrerBoostBps,
                payer: recipient,
                inviter,
              });
            }
          }
        } else {
          const sellAmount = isAggregator ? grossAmount : netAmount;
          const spender = (
            isAggregator ? quote.allowanceSpender ?? quote.tx?.to : router
          ) as `0x${string}` | undefined;
          if (BASE_RPC && spender) {
            const pub = createBasePublicClient();
            const allowance = await pub.readContract({
              address: token,
              abi: ERC20_ABI,
              functionName: "allowance",
              args: [recipient, spender],
            });
            if (allowance < sellAmount) {
              calls.push(
                buildContractCall(
                  token,
                  encodeB20ApproveCalldata(spender, sellAmount)
                )
              );
            }
          }

          if (isAggregator && quote.tx) {
            calls.push(
              buildExternalSwapCall(
                quote.tx.to as `0x${string}`,
                quote.tx.data as `0x${string}`,
                BigInt(quote.tx.value || "0")
              )
            );
          } else {
            const swapData =
              swapDex === "aerodrome"
                ? (receiveAsset === "eth"
                    ? encodeAerodromeSell({
                        tokenIn: token,
                        recipient,
                        amountIn: sellAmount,
                        amountOutMinimum: minOut,
                        stable: aeroStable,
                        hops: aeroHops,
                      })
                    : encodeAerodromeTokensForTokens({
                        tokenIn: token,
                        tokenOut: (receiveAsset === "usdc" ? USDC_BASE : args.receiveToken || USDC_BASE) as `0x${string}`,
                        amountIn: sellAmount,
                        amountOutMinimum: minOut,
                        recipient,
                        stable: aeroStable,
                        hops: aeroHops,
                      }))
                : swapDex === "slipstream" && slipPath
                  ? receiveAsset === "eth"
                    ? encodeSlipstreamPathSwapToEth({ path: slipPath, recipient, amountIn: sellAmount, amountOutMinimum: minOut })
                    : encodeSlipstreamPathSwap({ path: slipPath, recipient, amountIn: sellAmount, amountOutMinimum: minOut })
                : swapDex === "slipstream"
                  ? receiveAsset === "eth"
                    ? encodeSlipstreamSell({
                        tokenIn: token,
                        recipient,
                        amountIn: sellAmount,
                        amountOutMinimum: minOut,
                        tickSpacing: slipTick,
                      })
                    : encodeSlipstreamExactInput({
                        tokenIn: token,
                        tokenOut: (receiveAsset === "usdc" ? USDC_BASE : args.receiveToken || USDC_BASE) as `0x${string}`,
                        recipient,
                        amountIn: sellAmount,
                        amountOutMinimum: minOut,
                        tickSpacing: slipTick,
                      })
                  : uniPath
                    ? (receiveAsset === "eth"
                        ? encodeExactInputMultiHopToEth({
                            path: uniPath,
                            recipient,
                            amountIn: sellAmount,
                            amountOutMinimum: minOut,
                          })
                        : encodeExactInputMultiHop({
                            path: uniPath,
                            recipient,
                            amountIn: sellAmount,
                            amountOutMinimum: minOut,
                          }))
                    : receiveAsset === "eth"
                      ? encodeExactInputSingleToEth({
                          tokenIn: token,
                          recipient,
                          amountIn: sellAmount,
                          amountOutMinimum: minOut,
                          fee: uniFee,
                        })
                      : encodeExactInputSingle({
                          tokenIn: token,
                          tokenOut: (receiveAsset === "usdc" ? USDC_BASE : args.receiveToken || USDC_BASE) as `0x${string}`,
                          recipient,
                          amountIn: sellAmount,
                          amountOutMinimum: minOut,
                          fee: uniFee,
                        });
            calls.push(buildContractCall(router, swapData));
            if (!isAggregator && swapFee > BigInt(0)) {
              pushFeeSplitCalls(calls, swapFee, {
                native: false,
                token,
                creator: isLaunched ? creator : null,
                referrer,
                referrerBoostBps,
                payer: recipient,
                inviter,
              });
            }
          }
        }

        // Most swaps are not sponsored, so the wallet pays the network fee in ETH. With none left (it all
        // went into a buy), the wallet only says "make sure you have enough funds". USDC stock buys from
        // sponsored wallets are the exception: the app pays their fee.
        const sponsored =
          args.direction === "buy" &&
          payAsset === "usdc" &&
          sponsoredStockBuy({
            direction: args.direction,
            payAsset,
            isStock: !quote.isLaunchedToken && Boolean(getTokenizedStockByAddress(token)),
            walletSponsored: await walletGetsSponsor(activeConn, recipient),
          });
        if ((args.direction === "sell" || !payIsNative) && !sponsored) {
          const ethWei = await createBasePublicClient().getBalance({ address: recipient }).catch(() => null);
          if (ethWei !== null && lacksGasEth(ethWei)) {
            showToast("❌ You need a little ETH on Base for the network fee (usually under 1 cent). Your wallet has almost none. Add about $0.50 of ETH, then try again.", "");
            return false;
          }
        }

        // Browser wallets sign each call separately: approve, swap and every fee transfer
        // would be its own prompt, and a failed swap would leave the approval behind. Run the
        // same calls as one atomic Beefy Zap Router order instead (≤ 2 prompts, 1 for ETH).
        // Smart wallets already sign the whole batch at once, and the aggregator path is
        // already approve + swap with its fee inside the quote.
        let toSend = calls;
        if (!isAggregator && calls.length > 1 && !(await walletBatchesCalls(activeConn))) {
          const wrapped = await wrapSwapBatchForBrowserWallet(
            createBasePublicClient() as never,
            recipient,
            calls
          ).catch(() => null);
          if (wrapped && wrapped.calls.length < calls.length) toSend = wrapped.calls;
        }

        const hash = await sendAppTransactions(activeConn, wallet.address, toSend, {
          atomicBatch: true,
        });
        if (setSponsored) setSponsored((s) => s + 1);
        if (inviter) reportInvitePaid(hash, inviter);

        if (isLaunched && creator && swapFee > BigInt(0)) {
          const split = splitPlatformFee(swapFee, {
            creator,
            referrer: referrer ?? null,
            referrerBoostBps,
          });
          const trader = wallet.address.toLowerCase();
          const creatorShare =
            trader === creator.toLowerCase() ? BigInt(0) : split.creator;
          const referrerShare =
            referrer && trader === referrer.toLowerCase()
              ? BigInt(0)
              : split.referrer;
          void fetch("/api/launchpad/fees", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              txHash: hash,
              tokenAddress: token,
              tokenSymbol: args.symbol,
              trader: wallet.address,
              creator,
              referrer: referrer ?? null,
              direction: args.direction,
              feeAsset: swapFeeAsset,
              feeAmount: swapFee.toString(),
              creatorShare: creatorShare.toString(),
              platformShare: split.platform.toString(),
              referrerShare: referrerShare.toString(),
            }),
          }).catch(() => {});
        }

        const nextKeys = bumpWeeklyTxKey(wallet.address, "swap");
        setTxKeys((k) => ({ ...k, ...nextKeys }));
        const { credited, hitCap } = recordConfirmedInAppAction(
          wallet.address,
          "swap",
          nextKeys.swap ?? 0
        );
        setPointsRevision((n) => n + 1);
        const label = args.direction === "buy" ? "Buy" : "Sell";
        const via = dexLabel(swapDex);
        if (hitCap && credited === 0) {
          showToast(`${label} ${args.symbol} via ${via} — daily point cap reached`, hash);
        } else if (credited > 0) {
          showToast(`${label} ${args.symbol} via ${via} · +${credited} pts`, hash);
        } else {
          showToast(`✅ ${label} ${args.symbol} via ${via}`, hash);
        }
        return true;
      } catch (e) {
        const msg = txErrorText(e, "Swap failed");
        if (msg) showToast(`❌ ${msg}`, "");
        return false;
      } finally {
        setSwapLoading(false);
      }
    },
    [connType, setConnType, showToast, wallet, setPointsRevision, setTxKeys, setSponsored]
  );

  /**
   * Buys several stocks with USDC in one step. Every stock is quoted again first; if any has no
   * route or pays less than the person saw, nothing is sent.
   */
  const handleBasketBuy = useCallback(
    async (args: {
      legs: Array<{ symbol: string; token: string; decimals: number; usdc: string; floorOut: bigint }>;
      slippageBps: number;
    }): Promise<boolean> => {
      if (!wallet || args.legs.length === 0) return false;
      setSwapLoading(true);
      try {
        const activeConn = await resolveActiveConnType(connType, wallet.address);
        if (activeConn && activeConn !== connType) {
          setConnType(activeConn);
          persistConnType(activeConn);
        }
        if (!activeConn) {
          showToast("❌ Reconnect wallet to buy", "");
          return false;
        }
        const buyer = wallet.address as `0x${string}`;
        const batches = await walletBatchesCalls(activeConn);
        const pub = createBasePublicClient();
        const basketInviter = await resolveInviter(buyer);
        /** Quote every stock again and build what to send. A string is why nothing should be sent. */
        const prepare = async () => {
          const legs = await Promise.all(
            args.legs.map(async (leg) => ({
              ...leg,
              token: leg.token as `0x${string}`,
              quote: await fetchBasketQuote({ token: leg.token, decimals: leg.decimals, usdc: leg.usdc, slippageBps: args.slippageBps, taker: buyer }),
            }))
          );
          const moved = legs.find((l) => !l.quote.hasLiquidity || belowFloor(l.quote.amountOut, l.floorOut));
          if (moved) {
            return `${moved.quote.hasLiquidity ? `${moved.symbol} moved more than your slippage allows` : moved.quote.error || `No route for ${moved.symbol}`}. Nothing was sent.`;
          }
          const routers = [...new Set(legs.map((l) => l.quote.router?.toLowerCase()).filter(Boolean))] as `0x${string}`[];
          // A browser wallet's order lists every approval itself, so existing allowances are ignored there.
          const allowances = new Map<string, bigint>();
          if (batches) {
            for (const router of routers) {
              allowances.set(router, await pub.readContract({ address: USDC_BASE as `0x${string}`, abi: ERC20_ABI, functionName: "allowance", args: [buyer, router] }) as bigint);
            }
          }
          for (const router of routers) {
            if (!(await routerHasCode(router))) return "A swap router is unavailable on Base. Nothing was sent.";
          }
          const plan = buildBasketCalls(buyer, legs, allowances, basketInviter);
          if (!plan.ok) return plan.error;
          const balance = await pub.readContract({ address: USDC_BASE as `0x${string}`, abi: ERC20_ABI, functionName: "balanceOf", args: [buyer] }) as bigint;
          if (balance < plan.total) return "Not enough USDC for this basket";
          let toSend = plan.calls;
          if (!batches && plan.calls.length > 1) {
            // Never send a basket one stock at a time: it could stop half way.
            const wrapped = await wrapSwapBatchForBrowserWallet(pub as never, buyer, plan.calls).catch(() => null);
            if (!wrapped) return "Couldn't prepare a one-step order for this wallet. Nothing was sent.";
            toSend = wrapped.calls;
          }
          return { legs, toSend };
        };

        let ready = await prepare();
        if (typeof ready === "string") {
          showToast(`❌ ${ready}`, "");
          return false;
        }
        if (!batches && ready.toSend.length > 1) {
          // A browser wallet signs the USDC approval first. Prices move while it's mined, and the wallet's own node
          // can lag a block behind it (MetaMask then warns "likely to fail"): so send the approval, wait a block,
          // and quote again, so the order is built on fresh prices.
          await sendAppTransactions(activeConn, wallet.address, ready.toSend.slice(0, -1));
          await new Promise((r) => setTimeout(r, 3_000));
          ready = await prepare();
          if (typeof ready === "string") {
            showToast(`❌ ${ready.replace("Nothing was sent.", "")} Nothing was bought; your USDC approval stays, so trying again needs one step.`.replace("  ", " "), "");
            return false;
          }
        }
        const { legs, toSend } = ready;

        const hash = await sendAppTransactions(activeConn, wallet.address, toSend, { atomicBatch: true });
        if (basketInviter) reportInvitePaid(hash, basketInviter);
        if (setSponsored) setSponsored((s) => s + 1);
        const nextKeys = bumpWeeklyTxKey(wallet.address, "swap");
        setTxKeys((k) => ({ ...k, ...nextKeys }));
        recordConfirmedInAppAction(wallet.address, "swap", nextKeys.swap ?? 0);
        setPointsRevision((n) => n + 1);
        showToast(`✅ Bought ${legs.length} stock${legs.length === 1 ? "" : "s"}`, hash);
        return true;
      } catch (e) {
        const msg = txErrorText(e, "Purchase failed");
        if (msg) showToast(`❌ ${msg}`, "");
        return false;
      } finally {
        setSwapLoading(false);
      }
    },
    [connType, setConnType, showToast, wallet, setPointsRevision, setTxKeys, setSponsored]
  );

  /**
   * Sells several stocks for USDC in one step (all of them, or the ones picked). Every stock is quoted again
   * first; if any has no route or would pay less than the person saw, nothing is sent.
   */
  const handleBasketSell = useCallback(
    async (args: {
      legs: Array<{ symbol: string; token: string; decimals: number; amount: string; floorOut: bigint }>;
      slippageBps: number;
      /** What the sale pays out; USDC unless asked for ETH. */
      into?: SellInto;
    }): Promise<boolean> => {
      if (!wallet || args.legs.length === 0) return false;
      const into: SellInto = args.into ?? "usdc";
      setSwapLoading(true);
      try {
        const activeConn = await resolveActiveConnType(connType, wallet.address);
        if (activeConn && activeConn !== connType) {
          setConnType(activeConn);
          persistConnType(activeConn);
        }
        if (!activeConn) {
          showToast("❌ Reconnect wallet to sell", "");
          return false;
        }
        const seller = wallet.address as `0x${string}`;
        const pub = createBasePublicClient();
        const ethWei = await pub.getBalance({ address: seller }).catch(() => null);
        if (ethWei !== null && lacksGasEth(ethWei)) {
          showToast("❌ You need a little ETH on Base for the network fee (usually under 1 cent). Add about $0.50 of ETH, then try again.", "");
          return false;
        }
        const batches = await walletBatchesCalls(activeConn);
        const inviter = await resolveInviter(seller);
        type Leg = (typeof args.legs)[number];
        /** Quote these tokens again and build what to send. A string is why nothing should be sent. */
        const prepare = async (subset: Leg[]) => {
          const legs = await Promise.all(
            subset.map(async (leg) => ({
              ...leg,
              token: leg.token as `0x${string}`,
              raw: parseUnits(leg.amount, leg.decimals),
              quote: await fetchSellQuote({ token: leg.token, decimals: leg.decimals, amount: leg.amount, slippageBps: args.slippageBps, taker: seller, into }),
            }))
          );
          const moved = legs.find((l) => !l.quote.hasLiquidity || belowFloor(l.quote.amountOut, l.floorOut));
          if (moved) {
            return `${moved.quote.hasLiquidity ? `${moved.symbol} moved more than your slippage allows` : moved.quote.error || `No route for ${moved.symbol}`}. Nothing was sent.`;
          }
          for (const l of legs) {
            const held = (await pub.readContract({ address: l.token, abi: ERC20_ABI, functionName: "balanceOf", args: [seller] })) as bigint;
            if (held < l.raw) return `You hold less ${l.symbol} than this sale. Refresh and try again.`;
          }
          const routers = [...new Set(legs.map((l) => l.quote.router?.toLowerCase()).filter(Boolean))] as `0x${string}`[];
          for (const router of routers) {
            if (!(await routerHasCode(router))) return "A swap router is unavailable on Base. Nothing was sent.";
          }
          // A browser wallet's order lists every approval itself, so existing allowances are ignored there.
          const allowances = new Map<string, bigint>();
          if (batches) {
            for (const l of legs) {
              const router = l.quote.router as `0x${string}`;
              allowances.set(allowanceKey(l.token, router), (await pub.readContract({ address: l.token, abi: ERC20_ABI, functionName: "allowance", args: [seller, router] })) as bigint);
            }
          }
          const plan = buildBasketSellCalls(seller, legs.map((l) => ({ symbol: l.symbol, token: l.token, amount: l.raw, quote: l.quote })), allowances, inviter, into);
          if (!plan.ok) return plan.error;
          if (batches && !fitStockGasToTxCap(withStockGasPad(plan.calls.map(withStockGasHint)))) return TOO_BIG_FOR_ONE_TX;
          let toSend = plan.calls;
          if (!batches && plan.calls.length > 1) {
            // Never sell one token at a time: it could stop half way.
            const wrapped = await wrapSwapBatchForBrowserWallet(pub as never, seller, plan.calls).catch(() => null);
            if (!wrapped) return "Couldn't prepare a one-step sale for this wallet. Nothing was sent.";
            toSend = wrapped.calls;
          }
          return { legs, toSend };
        };

        const payoutName = into === "eth" ? "ETH" : "USDC";
        const recordSale = (hash: string) => {
          if (inviter) reportInvitePaid(hash, inviter);
          const nextKeys = bumpWeeklyTxKey(wallet.address, "swap");
          setTxKeys((k) => ({ ...k, ...nextKeys }));
          recordConfirmedInAppAction(wallet.address, "swap", nextKeys.swap ?? 0);
          setPointsRevision((n) => n + 1);
        };

        if (batches) {
          // A wallet that signs a batch gets the sale in steps; each step sells all its tokens or none.
          const steps = sellSteps(args.legs);
          let sold = 0;
          let lastHash = "";
          const stopped = (why: string) => {
            showToast(`⚠️ Sold ${sold} of ${args.legs.length} tokens for ${payoutName}. ${why} The rest weren't sold; select them and sell again.`, lastHash);
            return true;
          };
          for (let i = 0; i < steps.length; i++) {
            if (steps.length > 1) showToast(`Step ${i + 1} of ${steps.length}: confirm ${steps[i]!.length} tokens in your wallet`, "");
            const ready = await prepare(steps[i]!);
            if (typeof ready === "string") {
              if (sold === 0) { showToast(`❌ ${ready}`, ""); return false; }
              return stopped(ready.replace(" Nothing was sent.", ""));
            }
            try {
              lastHash = await sendAppTransactions(activeConn, wallet.address, ready.toSend, { atomicBatch: true });
            } catch (e) {
              if (sold === 0) throw e;
              return stopped(txErrorText(e, "The next step failed.") ?? "You cancelled the next step.");
            }
            recordSale(lastHash);
            sold += ready.legs.length;
          }
          showToast(`✅ Sold ${sold} token${sold === 1 ? "" : "s"} for ${payoutName}${steps.length > 1 ? ` in ${steps.length} steps` : ""}`, lastHash);
          return true;
        }

        let ready = await prepare(args.legs);
        if (typeof ready === "string") {
          showToast(`❌ ${ready}`, "");
          return false;
        }
        if (ready.toSend.length > 1) {
          // A browser wallet allows each stock first (one prompt per stock), then signs one sale. Prices move while
          // the approvals are mined, so quote again before building the sale.
          await sendAppTransactions(activeConn, wallet.address, ready.toSend.slice(0, -1));
          await new Promise((r) => setTimeout(r, 3_000));
          ready = await prepare(args.legs);
          if (typeof ready === "string") {
            showToast(`❌ ${ready.replace("Nothing was sent.", "")} Nothing was sold; the approvals stay, so trying again needs one step.`.replace("  ", " "), "");
            return false;
          }
        }
        const { legs, toSend } = ready;
        const hash = await sendAppTransactions(activeConn, wallet.address, toSend, { atomicBatch: true });
        recordSale(hash);
        showToast(`✅ Sold ${legs.length} token${legs.length === 1 ? "" : "s"} for ${payoutName}`, hash);
        return true;
      } catch (e) {
        const msg = txErrorText(e, "Sale failed");
        if (msg) showToast(`❌ ${msg}`, "");
        return false;
      } finally {
        setSwapLoading(false);
      }
    },
    [connType, setConnType, showToast, wallet, setPointsRevision, setTxKeys]
  );

  const handleSeedLiquidity = useCallback(
    async (args: {
      token: string;
      symbol: string;
      decimals: number;
      tokenAmount: string;
      seedEth: string;
      seedDex?: SeedDex;
    }): Promise<boolean> => {
      if (!wallet) return false;

      setSwapLoading(true);
      try {
        const activeConn = await resolveActiveConnType(connType, wallet.address);
        if (activeConn && activeConn !== connType) {
          setConnType(activeConn);
          persistConnType(activeConn);
        }
        if (!activeConn) {
          showToast("❌ Reconnect wallet to seed liquidity", "");
          return false;
        }

        const token = args.token as `0x${string}`;
        const creator = wallet.address as `0x${string}`;
        const tokenWei = parseUnits(args.tokenAmount, args.decimals);
        const ethWei = parseEther(args.seedEth);

        if (tokenWei <= BigInt(0) || ethWei <= BigInt(0)) {
          showToast("Invalid liquidity amounts", "");
          return false;
        }

        const calls = buildSeedLiquidityCalls({
          token,
          creator,
          tokenAmount: tokenWei,
          ethAmount: ethWei,
          dex: args.seedDex ?? "aerodrome",
        });
        const hash = await sendAppTransactions(activeConn, wallet.address, calls, {
          atomicBatch: true,
        });
        recordInAppTransaction(wallet.address);
        setPointsRevision((n) => n + 1);
        showToast(`💧 ${args.symbol} pool seeded on ${seedDexLabel(args.seedDex ?? "aerodrome")}`, hash);
        return true;
      } catch (e) {
        const msg = txErrorText(e, "Seed failed");
        if (msg) showToast(`❌ ${msg}`, "");
        return false;
      } finally {
        setSwapLoading(false);
      }
    },
    [connType, setConnType, showToast, wallet, setPointsRevision]
  );

  /** Withdraw the wallet's full WETH balance back to native ETH. */
  const handleUnwrapWeth = useCallback(async (): Promise<boolean> => {
    if (!wallet) return false;

    setSwapLoading(true);
    try {
      const activeConn = await resolveActiveConnType(connType, wallet.address);
      if (activeConn && activeConn !== connType) {
        setConnType(activeConn);
        persistConnType(activeConn);
      }
      if (!activeConn) {
        showToast("❌ Reconnect wallet to unwrap", "");
        return false;
      }

      const pub = createBasePublicClient();
      const balance = await pub.readContract({
        address: WETH_BASE,
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [wallet.address as `0x${string}`],
      });
      if (balance <= BigInt(0)) {
        showToast("No WETH to unwrap", "");
        return false;
      }

      const call = buildContractCall(WETH_BASE, encodeWethWithdrawCalldata(balance));
      const hash = await sendAppTransactions(activeConn, wallet.address, [call]);
      recordInAppTransaction(wallet.address);
      setPointsRevision((n) => n + 1);
      showToast("Unwrapped WETH to native ETH", hash);
      return true;
    } catch (e) {
      const msg = txErrorText(e, "Unwrap failed");
      if (msg) showToast(`❌ ${msg}`, "");
      return false;
    } finally {
      setSwapLoading(false);
    }
  }, [connType, setConnType, showToast, wallet, setPointsRevision]);

  const resetTransactionsState = useCallback(() => {
    setLaunchLoading(false);
    setSwapLoading(false);
  }, []);

  return {
    launchLoading,
    swapLoading,
    b20Activated,
    handleLaunchB20,
    handleTokenSwap,
    handleBasketBuy,
    handleBasketSell,
    handleSeedLiquidity,
    handleUnwrapWeth,
    resetTransactionsState,
  };
}
