"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import {
  type Address,
  createPublicClient,
  http,
  parseAbi,
} from "viem";
import { baseSepolia } from "viem/chains";
import { useAccount, useChainId } from "wagmi";
import { orderBookAbi } from "./abi";
import {
  buildApproveCall,
  buildCreateOrderCall,
  buildCreateTrailingStopCall,
  buildCreateBracketCall,
  buildUpdateOrderCall,
  buildCancelOrderCall,
  buildRefundExpiredCall,
  buildCreateDcaCall,
  buildCreateDcaSellCall,
  buildCreateLimitBuyWithExitsCall,
  buildCancelDcaCall,
  assertAllowedLimitOrderTx,
} from "./calls";
import {
  getLimitOrdersConfig,
  type StockMarketConfig,
  DEFAULT_KEEPER_FEE_BPS,
  DEFAULT_MAX_DEVIATION_BPS,
} from "@/src/config/limitOrders";
import { isLimitOrdersFeatureEnabled } from "./featureFlag";
import { createBasePublicClient, createBatchedBaseReadClient } from "@/lib/utils/base-rpc";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { buildContractCall } from "@/lib/utils/tx";
import type { WalletAppState } from "@/hooks/useWalletApp";
import type { OnChainOrder, OnChainPlan, GroupedOrderItem } from "./types";
import { groupOrders } from "./bracketGrouping";
import { mapOrderError } from "./errorMapper";
import { signMessageWithWallet } from "@/lib/auth/siwe-client";
import { saveFirstBuyHold } from "@/lib/plans/hold-client";
import { savePlanRules } from "@/lib/plans/rules-client";
import { createdPlanId } from "./createdPlanId";
import type { PlanRules } from "@/limit-orders/shared/planRules";

const ERC20_ABI = parseAbi([
  "function balanceOf(address account) external view returns (uint256)",
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function approve(address spender, uint256 amount) external returns (bool)",
]);

export interface MarketState extends StockMarketConfig {
  currentPrice: bigint | null;
  updatedAt: number;
  isStale: boolean;
  enabled: boolean;
  maxStockIn: bigint;
  maxQuoteIn: bigint;
  maxDeviationBps: number;
  userBalance: bigint;
  userAllowance: bigint;
  /** Unix time a queued risk change (new feed/adapter, looser bounds) takes effect; 0 = none. */
  pendingRiskEta: number;
}

export function useLimitOrders(app: WalletAppState) {
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const account = useAccount();
  const currentChainId = useChainId();

  // Injected EIP-1193 chain detection (e.g. MetaMask provider) initialized lazily
  const [injectedChainId, setInjectedChainId] = useState<number | undefined>(() => {
    if (typeof window !== "undefined") {
      try {
        const hex = (window as any).ethereum?.chainId;
        if (hex) {
          const parsed = typeof hex === "string" ? (hex.startsWith("0x") ? parseInt(hex, 16) : Number(hex)) : Number(hex);
          if (!isNaN(parsed) && parsed > 0) return parsed;
        }
      } catch {}
    }
    return undefined;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const eth = (window as any).ethereum;
    if (!eth?.on) return;
    const onChainChanged = (hex: any) => {
      try {
        if (hex) {
          const parsed = typeof hex === "string" ? (hex.startsWith("0x") ? parseInt(hex, 16) : Number(hex)) : Number(hex);
          if (!isNaN(parsed) && parsed > 0 && isMountedRef.current) {
            setInjectedChainId(parsed);
          }
        }
      } catch {}
    };
    eth.on("chainChanged", onChainChanged);
    return () => {
      try {
        eth.removeListener?.("chainChanged", onChainChanged);
      } catch {}
    };
  }, []);

  const chainId = (account.isConnected && account.chainId) ? account.chainId : (injectedChainId || account.chainId || currentChainId || 8453);
  const config = useMemo(() => getLimitOrdersConfig(chainId), [chainId]);

  const walletAddress = app.wallet?.address as Address | undefined;

  const [_loading, setLoading] = useState(false);
  /** Whether this wallet's orders and plans have been read: an empty list means "none" only when "ok". */
  const [ordersStatus, setOrdersStatus] = useState<"loading" | "ok" | "error">("loading");
  const [paused, setPaused] = useState(false);
  const [keeperFeeBps, setKeeperFeeBps] = useState<number>(DEFAULT_KEEPER_FEE_BPS);
  const [quoteBalance, setQuoteBalance] = useState<bigint>(0n);
  const [quoteAllowance, setQuoteAllowance] = useState<bigint>(0n);
  const [marketStates, setMarketStates] = useState<Record<string, MarketState>>({});
  const [openOrders, setOpenOrders] = useState<GroupedOrderItem[]>([]);
  const [historyOrders, setHistoryOrders] = useState<GroupedOrderItem[]>([]);
  const [plans, setPlans] = useState<OnChainPlan[]>([]);
  const [regionRestricted, setRegionRestricted] = useState(false);
  const [regionCountry, setRegionCountry] = useState<string | null>(null);
  const [txSubmitting, setTxSubmitting] = useState(false);
  const [txSuccessHash, setTxSuccessHash] = useState<string | null>(null);

  const publicClient = useMemo(() => createBasePublicClient(), []);
  // The panel reads several values per market; this sends them together. Orders still use publicClient.
  const readClient = useMemo(() => createBatchedBaseReadClient(), []);

  // 1. Fetch region check
  useEffect(() => {
    // With the feature off the check answers 404; there is nothing to gate.
    if (!isLimitOrdersFeatureEnabled()) return;
    let unmounted = false;
    async function checkRegion() {
      try {
        const res = await fetch("/api/limit-orders/region-check", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (!unmounted) {
            setRegionRestricted(Boolean(data.restricted));
            setRegionCountry(data.country || null);
          }
        }
      } catch {
        // development fallback
      }
    }
    checkRegion();
    return () => {
      unmounted = true;
    };
  }, []);

  // 2. Main data loader
  const loadData = useCallback(async () => {
    if (!config.orderBook || config.orderBook === "0x0000000000000000000000000000000000000000") {
      return;
    }

    try {
      setLoading(true);

      // Check contract paused & keeper fee
      try {
        const [isPaused, fee] = await Promise.all([
          readClient.readContract({
            address: config.orderBook,
            abi: orderBookAbi,
            functionName: "paused",
          }),
          readClient.readContract({
            address: config.orderBook,
            abi: orderBookAbi,
            functionName: "keeperFeeBps",
          }),
        ]);
        setPaused(Boolean(isPaused));
        setKeeperFeeBps(Number(fee));
      } catch {
        // Contract may not be deployed on chain yet
      }

      // Check Quote token balance & allowance
      if (walletAddress && config.quoteToken.address) {
        try {
          const [bal, allow] = await Promise.all([
            readClient.readContract({
              address: config.quoteToken.address,
              abi: ERC20_ABI,
              functionName: "balanceOf",
              args: [walletAddress],
            }),
            readClient.readContract({
              address: config.quoteToken.address,
              abi: ERC20_ABI,
              functionName: "allowance",
              args: [walletAddress, config.orderBook],
            }),
          ]);
          setQuoteBalance(bal);
          setQuoteAllowance(allow);
        } catch {
          // ignore
        }
      }

      // Check each Market
      const newMarkets: Record<string, MarketState> = {};
      const nowSec = Math.floor(Date.now() / 1000);

      await Promise.all(
        config.markets.map(async (m) => {
          let currentPrice: bigint | null = null;
          let updatedAt = 0;
          let isStale = false;
          let enabled = true;
          let maxStockIn = config.maxStockIn;
          let maxQuoteIn = config.maxQuoteIn;
          let maxDeviationBps = config.defaultMaxDeviationBps || DEFAULT_MAX_DEVIATION_BPS;
          let userBalance = 0n;
          let userAllowance = 0n;
          let pendingRiskEta = 0;

          try {
            const pr = (await readClient.readContract({
              address: config.orderBook,
              abi: orderBookAbi,
              functionName: "pendingRisk",
              args: [m.stockToken],
            })) as unknown as readonly [Address, Address, number, number, number];
            pendingRiskEta = Number(pr[4] ?? 0);
          } catch {
            // older deployment without the timelock
          }

          try {
            // Read market on-chain config
            const marketInfo = await readClient.readContract({
              address: config.orderBook,
              abi: orderBookAbi,
              functionName: "markets",
              args: [m.stockToken],
            });

            if (marketInfo) {
              const info = marketInfo as unknown as [
                Address,
                number,
                number,
                boolean,
                number,
                number,
                Address,
                bigint,
                bigint,
              ] & {
                enabled?: boolean;
                maxStockIn?: bigint;
                maxQuoteIn?: bigint;
                maxDeviationBps?: number;
              };
              enabled = info.enabled != null ? Boolean(info.enabled) : Boolean(info[3]);
              const onChainMaxStock = info.maxStockIn != null ? BigInt(info.maxStockIn) : BigInt(info[7]);
              const onChainMaxQuote = info.maxQuoteIn != null ? BigInt(info.maxQuoteIn) : BigInt(info[8]);
              const onChainDev = info.maxDeviationBps != null ? Number(info.maxDeviationBps) : Number(info[5]);

              if (onChainMaxStock > 0n) maxStockIn = onChainMaxStock;
              if (onChainMaxQuote > 0n) maxQuoteIn = onChainMaxQuote;
              if (onChainDev > 0) maxDeviationBps = onChainDev;
            }
          } catch {
            // ignore
          }

          try {
            // Read current price
            const priceRes = await readClient.readContract({
              address: config.orderBook,
              abi: orderBookAbi,
              functionName: "currentPrice",
              args: [m.stockToken],
            });
            if (priceRes) {
              currentPrice = priceRes[0];
              updatedAt = Number(priceRes[1]);
              isStale = nowSec - updatedAt > m.maxStalenessSeconds;
            }
          } catch {
            // Mock / fallback if market price not populated
          }

          if (walletAddress) {
            try {
              const [sBal, sAllow] = await Promise.all([
                readClient.readContract({
                  address: m.stockToken,
                  abi: ERC20_ABI,
                  functionName: "balanceOf",
                  args: [walletAddress],
                }),
                readClient.readContract({
                  address: m.stockToken,
                  abi: ERC20_ABI,
                  functionName: "allowance",
                  args: [walletAddress, config.orderBook],
                }),
              ]);
              userBalance = sBal;
              userAllowance = sAllow;
            } catch {
              // ignore
            }
          }

          newMarkets[m.stockToken.toLowerCase()] = {
            ...m,
            currentPrice,
            updatedAt,
            isStale,
            enabled,
            maxStockIn,
            maxQuoteIn,
            maxDeviationBps,
            userBalance,
            userAllowance,
            pendingRiskEta,
          };
        })
      );
      setMarketStates(newMarkets);

      // Fetch User Orders and Plans
      if (walletAddress) {
        try {
          const [orderIds, planIds] = await Promise.all([
            readClient.readContract({
              address: config.orderBook,
              abi: orderBookAbi,
              functionName: "ordersOf",
              args: [walletAddress],
            }),
            readClient.readContract({
              address: config.orderBook,
              abi: orderBookAbi,
              functionName: "plansOf",
              args: [walletAddress],
            }),
          ]);

          if (orderIds && orderIds.length > 0) {
            const rawOrders: OnChainOrder[] = [];
            await Promise.all(
              orderIds.map(async (id) => {
                try {
                  const o = await readClient.readContract({
                    address: config.orderBook,
                    abi: orderBookAbi,
                    functionName: "getOrder",
                    args: [id],
                  });
                  if (o) {
                    rawOrders.push({
                      id,
                      owner: o.owner,
                      expiry: Number(o.expiry),
                      orderType: Number(o.orderType),
                      status: Number(o.status),
                      trailBps: Number(o.trailBps),
                      stockToken: o.stockToken,
                      triggerPrice: o.triggerPrice,
                      amountIn: o.amountIn,
                      minAmountOut: o.minAmountOut,
                      peakPrice: o.peakPrice,
                      linkedId: o.linkedId,
                    });
                  }
                } catch {
                  // ignore
                }
              })
            );
            if (!isMountedRef.current) return;
            const grouped = groupOrders(rawOrders);
            setOpenOrders(grouped.open);
            setHistoryOrders(grouped.history);
          } else {
            if (isMountedRef.current) {
              setOpenOrders([]);
              setHistoryOrders([]);
            }
          }

          if (planIds && planIds.length > 0) {
            const rawPlans: OnChainPlan[] = [];
            await Promise.all(
              planIds.map(async (id) => {
                try {
                  const p = await readClient.readContract({
                    address: config.orderBook,
                    abi: orderBookAbi,
                    functionName: "getPlan",
                    args: [id],
                  });
                  if (p) {
                    let isSell = false;
                    try {
                      isSell = Boolean(
                        await readClient.readContract({
                          address: config.orderBook,
                          abi: orderBookAbi,
                          functionName: "isSellPlan",
                          args: [id],
                        })
                      );
                    } catch {
                      // older deployment without recurring sells
                    }
                    rawPlans.push({
                      id,
                      owner: p.owner,
                      status: Number(p.status),
                      remaining: Number(p.remaining),
                      interval: Number(p.interval),
                      nextTime: Number(p.nextTime),
                      stockToken: p.stockToken,
                      maxPrice: p.maxPrice,
                      amountPerBuy: p.amountPerBuy,
                      isSell,
                    });
                  }
                } catch {
                  // ignore
                }
              })
            );
            if (!isMountedRef.current) return;
            rawPlans.sort((a, b) => (b.id > a.id ? 1 : -1));
            setPlans(rawPlans);
          } else {
            if (isMountedRef.current) setPlans([]);
          }
          if (isMountedRef.current) setOrdersStatus("ok");
        } catch {
          // Keep what was read before; only a first read that fails shows as an error.
          if (isMountedRef.current) setOrdersStatus((s) => (s === "ok" ? s : "error"));
        }
      }
    } catch {
      if (isMountedRef.current) setOrdersStatus((s) => (s === "ok" ? s : "error"));
    } finally {
      if (isMountedRef.current) setLoading(false);
    }
  }, [config, readClient, walletAddress]);

  // 3. Polling every 15 seconds while mounted
  useEffect(() => {
    setOrdersStatus("loading");
    void loadData();
    const interval = setInterval(() => {
      void loadData();
    }, 15_000);
    return () => clearInterval(interval);
  }, [loadData]);

  // Actions
  const approveToken = useCallback(
    async (tokenAddress: Address, amount: bigint, label: string) => {
      if (!walletAddress || !config.orderBook || !app.connType) return false;
      try {
        setTxSubmitting(true);
        const req = buildApproveCall(tokenAddress, config.orderBook, amount);
        assertAllowedLimitOrderTx(req, config, amount);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          app.showToast(`Approved ${label}`, hash);
          await loadData();
          return true;
        }
        return false;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return false;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  const placeOrder = useCallback(
    async (args: {
      stockToken: Address;
      orderType: number;
      amountIn: bigint;
      triggerPrice: bigint;
      minAmountOut: bigint;
      expiry: number;
      label: string;
    }) => {
      if (!walletAddress || !config.orderBook || !app.connType) return null;
      try {
        setTxSubmitting(true);
        const req = buildCreateOrderCall({
          orderBook: config.orderBook,
          stockToken: args.stockToken,
          orderType: args.orderType,
          amountIn: args.amountIn,
          triggerPrice: args.triggerPrice,
          minAmountOut: args.minAmountOut,
          expiry: args.expiry,
        });
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          setTxSuccessHash(hash);
          app.showToast(`${args.label} placed successfully!`, hash);
          await loadData();
          return hash;
        }
        return null;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return null;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  const placeTrailingStop = useCallback(
    async (args: {
      stockToken: Address;
      amountIn: bigint;
      trailBps: number;
      minAmountOut: bigint;
      expiry: number;
    }) => {
      if (!walletAddress || !config.orderBook || !app.connType) return null;
      try {
        setTxSubmitting(true);
        const req = buildCreateTrailingStopCall({
          orderBook: config.orderBook,
          stockToken: args.stockToken,
          amountIn: args.amountIn,
          trailBps: args.trailBps,
          minAmountOut: args.minAmountOut,
          expiry: args.expiry,
        });
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          setTxSuccessHash(hash);
          app.showToast("Trailing stop placed successfully!", hash);
          await loadData();
          return hash;
        }
        return null;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return null;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  const placeBracket = useCallback(
    async (args: {
      stockToken: Address;
      amountIn: bigint;
      takeProfitPrice: bigint;
      stopLossPrice: bigint;
      minOutTakeProfit: bigint;
      minOutStopLoss: bigint;
      expiry: number;
    }) => {
      if (!walletAddress || !config.orderBook || !app.connType) return null;
      try {
        setTxSubmitting(true);
        const req = buildCreateBracketCall({
          orderBook: config.orderBook,
          stockToken: args.stockToken,
          amountIn: args.amountIn,
          takeProfitPrice: args.takeProfitPrice,
          stopLossPrice: args.stopLossPrice,
          minOutTakeProfit: args.minOutTakeProfit,
          minOutStopLoss: args.minOutStopLoss,
          expiry: args.expiry,
        });
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          setTxSuccessHash(hash);
          app.showToast("Bracket order placed successfully!", hash);
          await loadData();
          return hash;
        }
        return null;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return null;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  const updateOrder = useCallback(
    async (id: bigint, newTriggerPrice: bigint, newMinAmountOut: bigint) => {
      if (!walletAddress || !config.orderBook || !app.connType) return false;
      try {
        setTxSubmitting(true);
        const req = buildUpdateOrderCall({
          orderBook: config.orderBook,
          orderId: id,
          newTrigger: newTriggerPrice,
          newMinAmountOut,
        });
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          app.showToast(`Order #${id} updated successfully!`, hash);
          await loadData();
          return true;
        }
        return false;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return false;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  const cancelOrder = useCallback(
    async (id: bigint) => {
      if (!walletAddress || !config.orderBook || !app.connType) return false;
      try {
        setTxSubmitting(true);
        const req = buildCancelOrderCall(config.orderBook, id);
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          app.showToast(`Order #${id} cancelled and refunded.`, hash);
          await loadData();
          return true;
        }
        return false;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return false;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  const refundExpired = useCallback(
    async (id: bigint) => {
      if (!walletAddress || !config.orderBook || !app.connType) return false;
      try {
        setTxSubmitting(true);
        const req = buildRefundExpiredCall(config.orderBook, id);
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          app.showToast(`Expired order #${id} refunded.`, hash);
          await loadData();
          return true;
        }
        return false;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return false;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  const createDca = useCallback(
    async (args: {
      stockToken: Address;
      amountPerBuy: bigint;
      buys: number;
      interval: number;
      maxPrice: bigint;
    }) => {
      if (!walletAddress || !config.orderBook || !app.connType) return null;
      try {
        setTxSubmitting(true);
        const req = buildCreateDcaCall({
          orderBook: config.orderBook,
          stockToken: args.stockToken,
          amountPerBuy: args.amountPerBuy,
          buys: args.buys,
          interval: args.interval,
          maxPrice: args.maxPrice,
        });
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          setTxSuccessHash(hash);
          app.showToast("Recurring buy plan started successfully!", hash);
          await loadData();
          return hash;
        }
        return null;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return null;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  /**
   * Scale / ladder orders: several limit orders placed in ONE wallet confirmation. Every leg is an ordinary
   * createOrder call (same allowlist, same on-chain checks), so a failed leg reverts the whole batch.
   */
  const placeOrderBatch = useCallback(
    async (args: {
      stockToken: Address;
      legs: { orderType: number; amountIn: bigint; triggerPrice: bigint; minAmountOut: bigint }[];
      expiry: number;
      label: string;
    }) => {
      if (!walletAddress || !config.orderBook || !app.connType || args.legs.length === 0) return null;
      if (args.legs.length > 12) return null;
      try {
        setTxSubmitting(true);
        const calls = args.legs.map((leg) => {
          const req = buildCreateOrderCall({
            orderBook: config.orderBook,
            stockToken: args.stockToken,
            orderType: leg.orderType,
            amountIn: leg.amountIn,
            triggerPrice: leg.triggerPrice,
            minAmountOut: leg.minAmountOut,
            expiry: args.expiry,
          });
          assertAllowedLimitOrderTx(req, config);
          return buildContractCall(req.to, req.data, req.value ?? 0n);
        });
        const hash = await sendAppTransactions(app.connType, walletAddress, calls, {
          targetChainId: chainId === 84532 ? 84532 : 8453,
        });
        if (hash) {
          setTxSuccessHash(hash);
          app.showToast(`${args.label}: ${args.legs.length} orders placed!`, hash);
          await loadData();
          return hash;
        }
        return null;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return null;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  /** Limit buy + automatic take-profit / stop-loss on the tokens it buys. */
  const placeBuyWithExits = useCallback(
    async (args: {
      stockToken: Address;
      amountIn: bigint;
      triggerPrice: bigint;
      minAmountOut: bigint;
      expiry: number;
      takeProfitPrice: bigint;
      stopLossPrice: bigint;
      exitSlippageBps: number;
      exitDurationSec: number;
    }) => {
      if (!walletAddress || !config.orderBook || !app.connType) return null;
      try {
        setTxSubmitting(true);
        const req = buildCreateLimitBuyWithExitsCall({ orderBook: config.orderBook, ...args });
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          setTxSuccessHash(hash);
          app.showToast("Buy order with take-profit and stop-loss placed!", hash);
          await loadData();
          return hash;
        }
        return null;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return null;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  /** Cancel several open orders in ONE wallet confirmation (each leg of a bracket only once). */
  const cancelOrdersBatch = useCallback(
    async (ids: bigint[]) => {
      if (!walletAddress || !config.orderBook || !app.connType || ids.length === 0) return false;
      try {
        setTxSubmitting(true);
        const calls = ids.slice(0, 20).map((id) => {
          const req = buildCancelOrderCall(config.orderBook, id);
          assertAllowedLimitOrderTx(req, config);
          return buildContractCall(req.to, req.data, req.value ?? 0n);
        });
        const hash = await sendAppTransactions(app.connType, walletAddress, calls, {
          targetChainId: chainId === 84532 ? 84532 : 8453,
        });
        if (hash) {
          app.showToast(`Cancelled ${calls.length} order${calls.length === 1 ? "" : "s"}. Deposits refunded.`, hash);
          await loadData();
          return true;
        }
        return false;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return false;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  const createDcaSell = useCallback(
    async (args: {
      stockToken: Address;
      amountPerSell: bigint;
      sells: number;
      interval: number;
      minPrice: bigint;
    }) => {
      if (!walletAddress || !config.orderBook || !app.connType) return null;
      try {
        setTxSubmitting(true);
        const req = buildCreateDcaSellCall({
          orderBook: config.orderBook,
          stockToken: args.stockToken,
          amountPerSell: args.amountPerSell,
          sells: args.sells,
          interval: args.interval,
          minPrice: args.minPrice,
        });
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          setTxSuccessHash(hash);
          app.showToast("Recurring sell plan started successfully!", hash);
          await loadData();
          return hash;
        }
        return null;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return null;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  /** Sign a plain-text message with the connected wallet (used to sign plan rules; costs no gas). */
  const signMessage = useCallback(
    async (message: string): Promise<string> => {
      if (!walletAddress || !app.connType) throw new Error("Connect a wallet first.");
      return signMessageWithWallet(walletAddress, app.connType, message);
    },
    [walletAddress, app.connType]
  );

  /**
   * Save the same rules on the plans these create transactions made, one signature each (no gas). Waits
   * for each transaction, because a browser wallet returns before the plan exists. Anything that cannot
   * be confirmed, is declined or fails to save is returned in `failed`, never skipped silently.
   */
  const setRulesOnCreatedPlans = useCallback(
    async (txHashes: readonly string[], rules: PlanRules): Promise<{ saved: string[]; failed: string[] }> => {
      const saved: string[] = [];
      const failed: string[] = [];
      if (!walletAddress || !config.orderBook) return { saved, failed: [...txHashes] };
      const chain = chainId === 84532 ? 84532 : 8453;
      const client = chain === 84532 ? createPublicClient({ chain: baseSepolia, transport: http() }) : publicClient;
      for (const hash of txHashes) {
        try {
          const receipt = await client.waitForTransactionReceipt({ hash: hash as `0x${string}`, timeout: 90_000 });
          const planId = createdPlanId(receipt.logs, config.orderBook, walletAddress);
          if (planId === null) throw new Error("No plan in this transaction");
          await savePlanRules({ chainId: chain, orderBook: config.orderBook, planId, rules, sign: signMessage });
          saved.push(hash);
        } catch {
          failed.push(hash);
        }
      }
      return { saved, failed };
    },
    [chainId, config.orderBook, publicClient, signMessage, walletAddress]
  );

  /**
   * Ask the keeper to wait before the first run of plans about to be created, so their rules can be set
   * first. One signed message, no gas. Returns false (and says why) if it could not be saved.
   */
  const holdNewPlans = useCallback(async (): Promise<boolean> => {
    if (!walletAddress || !config.orderBook || !app.connType) return false;
    try {
      setTxSubmitting(true);
      const chain = chainId === 84532 ? 84532 : 8453;
      const client = chain === 84532 ? createPublicClient({ chain: baseSepolia, transport: http() }) : publicClient;
      const nextPlanId = (await client.readContract({ address: config.orderBook, abi: orderBookAbi, functionName: "nextPlanId" })) as bigint;
      await saveFirstBuyHold({ chainId: chain, orderBook: config.orderBook, owner: walletAddress, nextPlanId, sign: signMessage });
      return true;
    } catch (err) {
      const m = err instanceof Error ? err.message.split("\n")[0] : "";
      app.showToast(/reject|denied|cancel/i.test(m) ? "Signing was cancelled. No plan was created." : `${m || "Could not save that request."} No plan was created.`, "");
      return false;
    } finally {
      setTxSubmitting(false);
    }
  }, [app, chainId, config.orderBook, publicClient, signMessage, walletAddress]);

  const cancelDca = useCallback(
    async (id: bigint) => {
      if (!walletAddress || !config.orderBook || !app.connType) return false;
      try {
        setTxSubmitting(true);
        const req = buildCancelDcaCall(config.orderBook, id);
        assertAllowedLimitOrderTx(req, config);
        const hash = await sendAppTransactions(
          app.connType,
          walletAddress,
          [buildContractCall(req.to, req.data, req.value ?? 0n)],
          { targetChainId: chainId === 84532 ? 84532 : 8453 }
        );
        if (hash) {
          app.showToast(`DCA plan #${id} cancelled and unspent funds refunded.`, hash);
          await loadData();
          return true;
        }
        return false;
      } catch (err) {
        app.showToast(mapOrderError(err), "");
        return false;
      } finally {
        setTxSubmitting(false);
      }
    },
    [app, config, chainId, loadData, walletAddress]
  );

  return {
    ordersStatus,
    isEnabled: isLimitOrdersFeatureEnabled(),
    config,
    chainId,
    walletAddress,
    paused,
    keeperFeeBps,
    quoteBalance,
    quoteAllowance,
    marketStates,
    openOrders,
    historyOrders,
    plans,
    regionRestricted,
    regionCountry,
    txSubmitting,
    txSuccessHash,
    setTxSuccessHash,
    refresh: loadData,
    approveToken,
    placeOrder,
    placeTrailingStop,
    placeBracket,
    updateOrder,
    cancelOrder,
    refundExpired,
    createDca,
    createDcaSell,
    signMessage,
    holdNewPlans,
    setRulesOnCreatedPlans,
    placeOrderBatch,
    placeBuyWithExits,
    cancelOrdersBatch,
    cancelDca,
  };
}
