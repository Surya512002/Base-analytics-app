"use client";

import { useState } from "react";
import { formatUnits } from "viem";
import { ArrowDownToLine, Loader2 } from "lucide-react";
import TokenLogo from "@/components/ui/TokenLogo";
import { fetchSellQuote } from "@/lib/swap/basket-quote";
import { SELL_INTO_TOKEN, SELL_STEP_SIZE, sellSteps, type SellInto } from "@/lib/swap/basket-sell";
import type { SwapQuoteResponse } from "@/lib/api/launchpad-client";

export type SellableToken = { symbol: string; address: `0x${string}`; decimals: number; balanceRaw: bigint; valueUsd: number; logo?: string | null };

export type BasketSellRunner = (args: {
  legs: Array<{ symbol: string; token: string; decimals: number; amount: string; floorOut: bigint }>;
  slippageBps: number;
  into?: SellInto;
}) => Promise<boolean>;

const SLIPPAGE_BPS = 100;
const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** A payout amount: USDC as dollars, ETH to 5 significant digits. */
export const payout = (raw: bigint | string, into: SellInto) =>
  into === "usdc" ? usd(Number(formatUnits(BigInt(raw), 6))) : `${Number(Number(formatUnits(BigInt(raw), 18)).toPrecision(4))} ETH`;
/** A sale paying under this share of what the token is worth is a thin market, not a price to accept. */
const THIN_MARKET = 0.5;

/**
 * Sell every token in the wallet, or the ones picked, for USDC or ETH in one go. The review shows a live quote
 * per token; the sale is sent only at those prices or better (within the slippage), all or nothing.
 */
export default function SellHoldings({
  tokens,
  wallet,
  onSell,
  onDone,
  title = "Sell many at once",
  note,
  id,
  open,
  onOpenChange,
  ethUsd,
}: {
  tokens: SellableToken[];
  wallet: string;
  onSell: BasketSellRunner;
  onDone: () => void;
  title?: string;
  /** One line under the buttons, e.g. what is never sold. */
  note?: string;
  id?: string;
  /** Controlled open state, so a button elsewhere can open the box. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** ETH's price, to catch thin markets when selling for ETH; without it only USDC sales are checked. */
  ethUsd?: number | null;
}) {
  const [into, setInto] = useState<SellInto>("usdc");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [quotes, setQuotes] = useState<Record<string, SwapQuoteResponse> | null>(null);
  const [busy, setBusy] = useState<"quote" | "sell" | null>(null);
  const [error, setError] = useState("");

  // The payout token can't be sold for itself; leftovers under a cent get no price floor and would block the sale.
  const isPayout = (t: SellableToken) => t.address.toLowerCase() === SELL_INTO_TOKEN[into].toLowerCase();
  const worthSelling = tokens.filter((t) => t.valueUsd >= 0.01 && !isPayout(t));
  const chosen = worthSelling.filter((t) => picked.has(t.address));
  const allPicked = worthSelling.length > 0 && chosen.length === worthSelling.length;
  const reset = () => {
    setQuotes(null);
    setError("");
  };
  const toggle = (addr: string) => {
    reset();
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(addr)) next.delete(addr);
      else next.add(addr);
      return next;
    });
  };
  const amountOf = (t: SellableToken) => formatUnits(t.balanceRaw, t.decimals);

  const review = async () => {
    setBusy("quote");
    setError("");
    try {
      const got = await Promise.all(chosen.map(async (t) => [t.address, await fetchSellQuote({ token: t.address, decimals: t.decimals, amount: amountOf(t), slippageBps: SLIPPAGE_BPS, taker: wallet, into })] as const));
      const name = (addr: string) => tokens.find((t) => t.address === addr)?.symbol;
      const stuck = got.filter(([, q]) => !q.hasLiquidity);
      const tiny = got.filter(([, q]) => q.hasLiquidity && !(BigInt(q.amountOutMinimum || "0") > BigInt(0)));
      const outUsd = (q: SwapQuoteResponse) => (into === "usdc" ? Number(formatUnits(BigInt(q.amountOut), 6)) : ethUsd ? Number(formatUnits(BigInt(q.amountOut), 18)) * ethUsd : null);
      const thin = got.filter(([a, q]) => {
        const got$ = q.hasLiquidity ? outUsd(q) : null;
        const worth = tokens.find((t) => t.address === a)?.valueUsd ?? 0;
        return got$ != null && worth > 0 && got$ < worth * THIN_MARKET;
      });
      if (stuck.length) setError(`Can't be sold in one go right now: ${stuck.map(([a]) => name(a)).join(", ")}. Untick ${stuck.length === 1 ? "it" : "them"} to sell the rest${stuck.length === 1 ? ", or sell it on its own in Swap" : ""}.`);
      else if (thin.length) setError(`Thin market: ${thin.map(([a]) => name(a)).join(", ")} would sell for far less than ${thin.length === 1 ? "it is" : "they are"} worth. Untick ${thin.length === 1 ? "it" : "them"} to sell the rest.`);
      else if (tiny.length) setError(`Too small to sell: ${tiny.map(([a]) => name(a)).join(", ")}. Untick ${tiny.length === 1 ? "it" : "them"} to sell the rest.`);
      else setQuotes(Object.fromEntries(got));
    } catch {
      setError("Couldn't get prices just now. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const sell = async () => {
    if (!quotes) return;
    setBusy("sell");
    const ok = await onSell({
      legs: chosen.map((t) => ({ symbol: t.symbol, token: t.address, decimals: t.decimals, amount: amountOf(t), floorOut: BigInt(quotes[t.address]!.amountOutMinimum) })),
      slippageBps: SLIPPAGE_BPS,
      into,
    });
    setBusy(null);
    if (ok) {
      setPicked(new Set());
      setQuotes(null);
      onDone();
    }
  };

  const total = quotes ? chosen.reduce((n, t) => n + BigInt(quotes[t.address]!.amountOut), BigInt(0)) : BigInt(0);
  const least = quotes ? chosen.reduce((n, t) => n + BigInt(quotes[t.address]!.amountOutMinimum), BigInt(0)) : BigInt(0);
  const pickedUsd = chosen.reduce((n, t) => n + t.valueUsd, 0);
  const label = into === "usdc" ? "USDC" : "ETH";

  return (
    <details
      id={id}
      open={open}
      onToggle={(e) => onOpenChange?.((e.currentTarget as HTMLDetailsElement).open)}
      className="group @container scroll-mt-24 rounded-3xl border-2 border-[var(--brand)]/40 bg-[var(--surface)] p-4 sm:p-5"
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm font-black text-[var(--ink)]">
        <ArrowDownToLine size={15} className="text-[var(--brand-text)]" aria-hidden /> {title}
        <span className="rounded-full bg-[var(--brand)] px-2 py-0.5 text-[10px] font-black uppercase text-white">One click</span>
        <span className="ml-auto text-[11px] font-bold text-[var(--ink-muted)]">Pick tokens, get USDC or ETH</span>
      </summary>

      <div className="mt-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[var(--ink-soft)]">Get</span>
          <div role="radiogroup" aria-label="What you get" className="inline-flex rounded-full border border-[var(--border-subtle)] p-0.5">
            {(["usdc", "eth"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={into === k}
                onClick={() => {
                  setInto(k);
                  reset();
                }}
                className={`min-h-[36px] cursor-pointer rounded-full px-4 text-xs font-black ${into === k ? "bg-[var(--brand)] text-white" : "text-[var(--ink-muted)]"}`}
              >
                {k === "usdc" ? "USDC" : "ETH"}
              </button>
            ))}
          </div>
          <label className="ml-auto flex min-h-[40px] items-center gap-2 text-xs font-bold text-[var(--ink-soft)]">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={() => {
                reset();
                setPicked(allPicked ? new Set() : new Set(worthSelling.map((t) => t.address)));
              }}
              className="h-4 w-4 accent-[var(--brand)]"
            />
            Select all ({worthSelling.length})
          </label>
        </div>
        {worthSelling.length < tokens.length && <p className="text-[11px] text-[var(--ink-muted)]">Leftovers under 1¢{tokens.some(isPayout) ? ` and ${label} itself` : ""} aren&apos;t listed.</p>}

        <ul className="grid gap-2 @lg:grid-cols-2">
          {worthSelling.map((t) => {
            const q = quotes?.[t.address];
            return (
              <li key={t.address} className="min-w-0">
                <label className="flex min-h-[52px] min-w-0 cursor-pointer items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2 has-[:checked]:border-[var(--brand)]">
                  <input type="checkbox" checked={picked.has(t.address)} onChange={() => toggle(t.address)} className="h-4 w-4 shrink-0 accent-[var(--brand)]" aria-label={`Sell all ${t.symbol}`} />
                  <TokenLogo src={t.logo ?? undefined} address={t.address} symbol={t.symbol} size={28} alt="" />
                  <span className="min-w-0 flex-1 text-xs tabular-nums">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-black text-[var(--ink)]">{t.symbol}</span>
                      <span className="shrink-0 font-bold text-[var(--ink)]">{usd(t.valueUsd)}</span>
                    </span>
                    <span className="flex items-baseline justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
                      <span className="truncate">{Number(Number(amountOf(t)).toPrecision(4))} tokens</span>
                      {q && (
                        <span className="shrink-0 font-bold text-[var(--ink)]">
                          ≈ {payout(q.amountOut, into)}
                          <span className="hidden font-normal text-[var(--ink-muted)] @lg:inline"> · at least {payout(q.amountOutMinimum, into)}</span>
                        </span>
                      )}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>

        {error && <p className="text-xs font-bold text-red-500">{error}</p>}

        {quotes && chosen.length > 0 && (
          <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-xs text-[var(--ink-soft)]">
            You get about <b className="text-[var(--ink)]">{payout(total, into)}</b>, at least {payout(least, into)}, after the 0.1% fee.
            {" "}MetaMask and other browser wallets ask once per token to allow the sale, then sell everything in one go: all of it or nothing.
            {chosen.length > SELL_STEP_SIZE && ` Coinbase Wallet and smart wallets confirm it in ${sellSteps(chosen).length} steps of up to ${SELL_STEP_SIZE} tokens; each step sells all its tokens or none.`}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {!quotes ? (
            <button type="button" disabled={chosen.length === 0 || busy !== null} onClick={() => void review()} className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-[var(--brand)] px-5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">
              {busy === "quote" && <Loader2 size={14} className="animate-spin" />}
              {chosen.length === 0 ? "Pick tokens to sell" : `Review: sell ${allPicked ? "all " : ""}${chosen.length} (${usd(pickedUsd)}) for ${label}`}
            </button>
          ) : (
            <>
              <button type="button" disabled={busy !== null} onClick={() => void sell()} className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl bg-[var(--brand)] px-5 text-sm font-bold text-white disabled:opacity-50">
                {busy === "sell" && <Loader2 size={14} className="animate-spin" />}
                Confirm: sell {chosen.length} for ≈ {payout(total, into)}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => setQuotes(null)} className="min-h-[44px] cursor-pointer rounded-xl border border-[var(--border-subtle)] px-4 text-sm font-bold text-[var(--ink-soft)]">
                Back
              </button>
            </>
          )}
        </div>
        <p className="text-[11px] text-[var(--ink-muted)]">{note ? `${note} ` : ""}Not investment advice.</p>
      </div>
    </details>
  );
}
