"use client";

import { useState } from "react";
import { formatUnits } from "viem";
import { ArrowDownToLine, Loader2 } from "lucide-react";
import TokenLogo from "@/components/ui/TokenLogo";
import { fetchSellQuote } from "@/lib/swap/basket-quote";
import type { SwapQuoteResponse } from "@/lib/api/launchpad-client";

export type SellableStock = { symbol: string; address: `0x${string}`; decimals: number; balanceRaw: bigint; valueUsd: number };

export type BasketSellRunner = (args: {
  legs: Array<{ symbol: string; token: string; decimals: number; amount: string; floorOut: bigint }>;
  slippageBps: number;
}) => Promise<boolean>;

const SLIPPAGE_BPS = 100;
const usdc = (raw: bigint | string) => `$${Number(formatUnits(BigInt(raw), 6)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Sell every stock in the wallet, or the ones picked, for USDC in one go. The review shows a live quote per
 * stock; the sale is sent only at those prices or better (within the slippage), all or nothing.
 */
export default function SellHoldings({ stocks, wallet, onSell, onDone }: { stocks: SellableStock[]; wallet: string; onSell: BasketSellRunner; onDone: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [quotes, setQuotes] = useState<Record<string, SwapQuoteResponse> | null>(null);
  const [busy, setBusy] = useState<"quote" | "sell" | null>(null);
  const [error, setError] = useState("");

  const chosen = stocks.filter((s) => picked.has(s.address));
  // Leftovers worth under a cent get no price floor from the exchange, which would block the whole sale.
  const worthSelling = stocks.filter((s) => s.valueUsd >= 0.01);
  const allPicked = worthSelling.length > 0 && worthSelling.every((s) => picked.has(s.address)) && chosen.length === worthSelling.length;
  const toggle = (addr: string) => {
    setQuotes(null);
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(addr)) next.delete(addr);
      else next.add(addr);
      return next;
    });
  };
  const amountOf = (s: SellableStock) => formatUnits(s.balanceRaw, s.decimals);

  const review = async () => {
    setBusy("quote");
    setError("");
    try {
      const got = await Promise.all(chosen.map(async (s) => [s.address, await fetchSellQuote({ token: s.address, decimals: s.decimals, amount: amountOf(s), slippageBps: SLIPPAGE_BPS, taker: wallet })] as const));
      const name = (addr: string) => stocks.find((s) => s.address === addr)?.symbol;
      const stuck = got.find(([, q]) => !q.hasLiquidity);
      const tiny = got.filter(([, q]) => q.hasLiquidity && !(BigInt(q.amountOutMinimum || "0") > BigInt(0)));
      if (stuck) setError(`${name(stuck[0])} can't be sold right now${stuck[1].error ? `: ${stuck[1].error}` : ""}. Untick it to sell the rest.`);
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
      legs: chosen.map((s) => ({ symbol: s.symbol, token: s.address, decimals: s.decimals, amount: amountOf(s), floorOut: BigInt(quotes[s.address]!.amountOutMinimum) })),
      slippageBps: SLIPPAGE_BPS,
    });
    setBusy(null);
    if (ok) {
      setPicked(new Set());
      setQuotes(null);
      onDone();
    }
  };

  const total = quotes ? chosen.reduce((n, s) => n + BigInt(quotes[s.address]!.amountOut), BigInt(0)) : BigInt(0);
  const least = quotes ? chosen.reduce((n, s) => n + BigInt(quotes[s.address]!.amountOutMinimum), BigInt(0)) : BigInt(0);

  return (
    <details className="group rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-black text-[var(--ink)]">
        <ArrowDownToLine size={15} /> Sell stocks for USDC
        <span className="ml-auto text-[11px] font-bold text-[var(--ink-muted)]">All or the ones you pick, in one go</span>
      </summary>

      <div className="mt-3 space-y-3">
        <label className="flex min-h-[40px] items-center gap-2 text-xs font-bold text-[var(--ink-soft)]">
          <input type="checkbox" checked={allPicked} onChange={() => { setQuotes(null); setPicked(allPicked ? new Set() : new Set(worthSelling.map((s) => s.address))); }} className="h-4 w-4 accent-[var(--brand)]" />
          Select all ({worthSelling.length}){worthSelling.length < stocks.length && <span className="font-normal text-[var(--ink-muted)]"> · leftovers under 1¢ left out</span>}
        </label>
        <ul className="grid gap-2 sm:grid-cols-2">
          {stocks.map((s) => {
            const q = quotes?.[s.address];
            return (
              <li key={s.address}>
                <label className="flex min-h-[52px] cursor-pointer items-center gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2 has-[:checked]:border-[var(--brand)]">
                  <input type="checkbox" checked={picked.has(s.address)} onChange={() => toggle(s.address)} className="h-4 w-4 accent-[var(--brand)]" aria-label={`Sell all ${s.symbol}`} />
                  <TokenLogo address={s.address} symbol={s.symbol} size={28} alt="" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-black text-[var(--ink)]">{s.symbol}</span>
                    <span className="block text-[11px] text-[var(--ink-muted)]">{Number(amountOf(s)).toPrecision(4)} tokens</span>
                  </span>
                  <span className="text-right text-xs font-bold tabular-nums text-[var(--ink)]">
                    {q ? <>≈ {usdc(q.amountOut)}<span className="block text-[10px] font-normal text-[var(--ink-muted)]">at least {usdc(q.amountOutMinimum)}</span></> : s.valueUsd > 0 ? usd(s.valueUsd) : "—"}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>

        {error && <p className="text-xs font-bold text-red-500">{error}</p>}

        {quotes && chosen.length > 0 && (
          <p className="rounded-2xl bg-[var(--surface-2)] p-3 text-xs text-[var(--ink-soft)]">
            You get about <b className="text-[var(--ink)]">{usdc(total)} USDC</b>, at least {usdc(least)}, after the 0.1% fee. All of it sells, or nothing does.
            {" "}Browser wallets like MetaMask ask once per stock to allow the sale, then once to sell.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          {!quotes ? (
            <button type="button" disabled={chosen.length === 0 || busy !== null} onClick={() => void review()} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--brand)] px-5 text-sm font-bold text-white disabled:opacity-50">
              {busy === "quote" && <Loader2 size={14} className="animate-spin" />}
              {chosen.length === 0 ? "Pick stocks to sell" : allPicked ? `Review: sell all ${chosen.length}` : `Review: sell ${chosen.length} selected`}
            </button>
          ) : (
            <>
              <button type="button" disabled={busy !== null} onClick={() => void sell()} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--brand)] px-5 text-sm font-bold text-white disabled:opacity-50">
                {busy === "sell" && <Loader2 size={14} className="animate-spin" />}
                Confirm: sell {chosen.length} for ≈ {usdc(total)}
              </button>
              <button type="button" disabled={busy !== null} onClick={() => setQuotes(null)} className="min-h-[44px] rounded-xl border border-[var(--border-subtle)] px-4 text-sm font-bold text-[var(--ink-soft)]">
                Back
              </button>
            </>
          )}
        </div>
        <p className="text-[11px] text-[var(--ink-muted)]">Stocks locked as loan security aren&apos;t sold. Not investment advice.</p>
      </div>
    </details>
  );
}
