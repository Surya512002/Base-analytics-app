"use client";

import { useMemo, useRef, useState } from "react";
import { formatUnits } from "viem";
import { AlertTriangle, CalendarClock, Layers, Loader2, Plus, Trash2, TrendingDown } from "lucide-react";
import TokenLogo from "@/components/ui/TokenLogo";
import { parseDecimalInput } from "@/src/lib/limitOrders/orderMath";
import {
  MAX_BASKET_STOCKS,
  PLAN_PRESETS,
  ceilingBelow,
  ceilingFromPct,
  composeBasketPlan,
  equalWeights,
  keeperFeeUsd,
  normalizeWeights,
  type ComposerStock,
} from "@/src/lib/limitOrders/planComposer";
import type { useLimitOrders } from "@/src/lib/limitOrders/useLimitOrders";
import { getOrdersConfigError } from "@/src/config/limitOrders";
import MyPlansPanel from "./MyPlansPanel";
import { PLAN_RULES_ENABLED } from "@/lib/plans/hold-client";
import { BUY_TIMES, localWhen, nextBuyAt, planInterval, timingRules, type BuyDay, type BuyTime } from "@/src/lib/limitOrders/buyTiming";
import HoldFirstBuyToggle from "./HoldFirstBuyToggle";

const FREQUENCIES = [
  { label: "Daily", seconds: 86_400, word: "day" },
  { label: "Weekly", seconds: 604_800, word: "week" },
  { label: "Every 2 weeks", seconds: 1_209_600, word: "2 weeks" },
  { label: "Monthly", seconds: 2_592_000, word: "30 days" },
] as const;

const PRESET_ICONS: Record<string, typeof CalendarClock> = { weekly: CalendarClock, spread: Layers, dips: TrendingDown };
const card = "space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5";

/** Numbered heading, so the form reads as three short steps. */
function StepTitle({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <h4 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
      <span aria-hidden className="grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs text-white">{n}</span>
      {children}
    </h4>
  );
}

const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fromUnits = (v: bigint) => Number(formatUnits(v, 6));
const mixKey = (wallet: string) => `stock_portfolio_targets_v1_${wallet.toLowerCase()}`;

type Row = { stockToken: `0x${string}`; weight: string };

function durationText(seconds: number): string {
  const days = Math.round(seconds / 86_400);
  if (days < 1) return "under a day";
  if (days < 60) return `${days} day${days === 1 ? "" : "s"}`;
  return `about ${Math.round(days / 30)} months`;
}

/**
 * Invest in several stocks over time with one plan: pick the stocks and weights, a budget, how many
 * buys and how often. It starts one ordinary on-chain recurring buy per stock, so every limit, fee and
 * safety rule is the contract's own. Works with every wallet: one USDC approval, then one confirmation
 * per stock. If a step fails it stops, keeps what was created, and lets you continue.
 */
export default function InvestPlanComposer({
  limitOrders,
  onConnectWallet,
}: {
  limitOrders: ReturnType<typeof useLimitOrders>;
  onConnectWallet?: () => void;
}) {
  const { config, chainId, walletAddress, paused, regionRestricted, marketStates, plans, keeperFeeBps, quoteBalance, quoteAllowance, txSubmitting, approveToken, createDca, cancelDca, holdNewPlans, setRulesOnCreatedPlans } = limitOrders;

  const stockMarkets = useMemo(() => config.markets.filter((m) => (m.kind ?? "stock") === "stock"), [config.markets]);
  const [rows, setRows] = useState<Row[]>([]);
  const [budget, setBudget] = useState("");
  const [buysInput, setBuysInput] = useState("12");
  const [freq, setFreq] = useState<number>(604_800);
  const [ceilingPct, setCeilingPct] = useState("");
  const [dipOn, setDipOn] = useState(false);
  const [dipShare, setDipShare] = useState("30");
  const [dipBelow, setDipBelow] = useState("5");
  const [holdFirst, setHoldFirst] = useState(false);
  const [buyTime, setBuyTime] = useState<BuyTime>("open");
  const [buyDay, setBuyDay] = useState<BuyDay>("any");
  // Create transactions still waiting for their buy time to be saved, kept so "Continue" can finish the job.
  const untimedTx = useRef<string[]>([]);
  const [created, setCreated] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const locked = created.length > 0;
  const configError = getOrdersConfigError(config, chainId);

  const stocks: ComposerStock[] = rows.flatMap((r) => {
    const m = stockMarkets.find((x) => x.stockToken.toLowerCase() === r.stockToken.toLowerCase());
    const st = marketStates[r.stockToken.toLowerCase()];
    if (!m || !st) return [];
    return [{ symbol: m.symbol, stockToken: r.stockToken, weightPct: Number(r.weight), maxQuoteIn: st.maxQuoteIn }];
  });

  const budgetUnits = parseDecimalInput(budget, 6) ?? 0n;
  const buys = Number(buysInput);
  const rowsKey = JSON.stringify(rows);
  const dip = dipOn ? { sharePct: Number(dipShare), belowPct: Number(dipBelow) } : null;
  const composed = useMemo(
    // Without a wallet there is no balance to check yet: the preview is for trying the numbers.
    () => composeBasketPlan({ stocks, budget: budgetUnits, buys, intervalSec: freq, balance: walletAddress ? quoteBalance : budgetUnits, dip }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowsKey, budgetUnits, buys, freq, walletAddress, quoteBalance, marketStates, dipOn, dipShare, dipBelow]
  );
  const activePreset = PLAN_PRESETS.find(
    (p) => String(p.buys) === buysInput && p.intervalSec === freq && Boolean(p.dip) === dipOn && (!p.dip || (String(p.dip.sharePct) === dipShare && String(p.dip.belowPct) === dipBelow))
  );
  const applyPreset = (p: (typeof PLAN_PRESETS)[number]) => {
    setBuysInput(String(p.buys));
    setFreq(p.intervalSec);
    setDipOn(Boolean(p.dip));
    if (p.dip) {
      setDipShare(String(p.dip.sharePct));
      setDipBelow(String(p.dip.belowPct));
    }
  };

  const remaining = composed.ok ? composed.plan.legs.filter((l) => !created.includes(l.key)) : [];
  const remainingTotal = remaining.reduce((a, l) => a + l.total, 0n);
  const needsApproval = remainingTotal > quoteAllowance;
  // Without the keeper's rules service a chosen time could not be honoured, so the choice is not offered.
  const rules = PLAN_RULES_ENABLED ? timingRules(buyTime, buyDay, freq) : null;
  const nextAt = rows[0] ? nextBuyAt(new Date(), chainId, rows[0].stockToken, rules) : null;
  const ceilingNum = ceilingPct.trim() === "" ? null : Number(ceilingPct);
  const ceilingError = ceilingNum !== null && (!Number.isFinite(ceilingNum) || ceilingNum < 0 || ceilingNum > 1000) ? "Enter a percent from 0 to 1000, or leave it blank." : null;

  const setWeights = (w: number[]) => setRows((r) => r.map((row, i) => ({ ...row, weight: String(w[i] ?? 0) })));
  const addStock = (addr: string) => {
    if (!addr || rows.length >= MAX_BASKET_STOCKS) return;
    const next = [...rows, { stockToken: addr as `0x${string}`, weight: "0" }];
    setRows(next.map((row, i) => ({ ...row, weight: String(equalWeights(next.length)[i]) })));
  };
  const loadMix = () => {
    if (!walletAddress) return;
    try {
      const raw = JSON.parse(localStorage.getItem(mixKey(walletAddress)) ?? "null") as Record<string, number> | null;
      if (!raw) return setMessage("No saved target mix yet. Set one in Account → Holdings.");
      const picked = Object.entries(raw)
        .flatMap(([symbol, w]) => {
          const m = stockMarkets.find((x) => x.symbol === symbol);
          return m && typeof w === "number" ? [{ token: m.stockToken, w }] : [];
        })
        .sort((a, b) => b.w - a.w)
        .slice(0, MAX_BASKET_STOCKS);
      if (picked.length === 0) return setMessage("None of the stocks in your saved mix can be bought with plans yet.");
      const w = normalizeWeights(picked.map((p) => p.w));
      setRows(picked.map((p, i) => ({ stockToken: p.token as `0x${string}`, weight: String(w[i]) })));
      setMessage(picked.length < Object.keys(raw).length ? "Some stocks in your mix can't be bought with plans yet, so the others were scaled up to fill 100%." : null);
    } catch {
      setMessage("Couldn't read your saved mix.");
    }
  };

  const approve = async () => {
    if (remainingTotal <= 0n) return;
    await approveToken(config.quoteToken.address, remainingTotal, config.quoteToken.symbol);
  };

  const start = async () => {
    if (!composed.ok || running || ceilingError) return;
    setConfirming(false);
    setRunning(true);
    setMessage(null);
    const done: string[] = [...created];
    try {
      // Saved before any plan exists, so the keeper already knows when the first one appears.
      if ((rules || holdFirst) && !(await holdNewPlans())) {
        setMessage(rules ? "Nothing was started: the buy time could not be saved. Try again." : "Nothing was started. Try again, or untick the option to let the first buys run right away.");
        return;
      }
      for (const leg of composed.plan.legs) {
        if (done.includes(leg.key)) continue;
        const st = marketStates[leg.stockToken.toLowerCase()];
        const today = st?.currentPrice ?? null;
        // A dip plan always needs its lower ceiling; other plans only if the user asked for a limit.
        const limited = leg.kind === "dip" || ceilingNum !== null;
        const maxPrice = leg.kind === "dip" ? ceilingBelow(today, Number(dipBelow)) : ceilingNum !== null ? ceilingFromPct(today, ceilingNum) : 0n;
        if (limited && maxPrice === null) {
          setMessage(`${leg.symbol}: its price isn't available right now, so a price limit can't be set. Clear the limit or try again.`);
          break;
        }
        const hash = await createDca({ stockToken: leg.stockToken, amountPerBuy: leg.amountPerBuy, buys: leg.buys, interval: planInterval(freq, rules), maxPrice: maxPrice ?? 0n });
        if (!hash) {
          setMessage(`Stopped at ${leg.symbol}. ${done.length} of ${composed.plan.legs.length} plans were created and are running. Nothing else was started. Press the button again to continue with the rest.`);
          break;
        }
        done.push(leg.key);
        setCreated([...done]);
        if (rules) untimedTx.current.push(hash);
      }
      let untimed = 0;
      if (rules && untimedTx.current.length > 0) {
        const result = await setRulesOnCreatedPlans(untimedTx.current, rules);
        untimedTx.current = result.failed;
        untimed = result.failed.length;
      }
      if (untimed > 0) {
        setMessage(`The buy time was not saved on ${untimed} new plan${untimed === 1 ? "" : "s"}. Open "Add rules" below within 30 minutes, or cancel; otherwise ${untimed === 1 ? "it buys" : "they buy"} at any open market hour.`);
      } else if (composed.ok && composed.plan.legs.every((l) => done.includes(l.key))) {
        setMessage(
          rules
            ? `All ${done.length} plans are set to buy at your chosen time.`
            : holdFirst
              ? `All ${done.length} plans are created. Open "Add rules" on each one below. Their first buys wait for you for up to 30 minutes.`
              : `All ${done.length} plans are running. ${dipOn ? "Regular plans buy" : "Each one buys"} when the market is open, then every ${FREQUENCIES.find((f) => f.seconds === freq)?.word ?? "interval"}.${dipOn ? " Dip plans wait until the price is low enough." : ""}`
        );
      }
    } finally {
      setRunning(false);
    }
  };

  const reset = () => {
    setCreated([]);
    setMessage(null);
    untimedTx.current = [];
    setConfirming(false);
  };

  if (!walletAddress && configError) {
    return (
      <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-6 text-center">
        <h3 className="text-base font-bold text-[var(--ink)]">Invest in several stocks over time</h3>
        <p className="mx-auto max-w-sm text-xs text-[var(--ink-muted)]">Connect a wallet to build a plan.</p>
        {onConnectWallet && (
          <button type="button" onClick={onConnectWallet} className="min-h-[44px] rounded-xl bg-[var(--brand)] px-5 text-sm font-bold text-white">
            Connect wallet
          </button>
        )}
      </div>
    );
  }

  if (configError) {
    return (
      <div role="alert" className="flex items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-[var(--ink)]">
        <AlertTriangle size={15} className="mt-0.5 shrink-0" />
        <span>{configError}</span>
      </div>
    );
  }

  const unused = stockMarkets.filter((m) => !rows.some((r) => r.stockToken.toLowerCase() === m.stockToken.toLowerCase()));
  const blocked = paused || regionRestricted;
  const field = "min-h-[40px] rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 text-sm font-bold text-[var(--ink)] outline-none";

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <div className="min-w-0 space-y-4">
      <div className="space-y-1.5 rounded-3xl border border-[var(--brand)]/25 bg-[var(--brand-soft)] p-4 sm:p-5">
        <h3 className="flex items-center gap-2 text-lg font-black text-[var(--ink)]">
          <CalendarClock size={18} className="text-[var(--brand-text)]" /> Invest in several stocks over time
        </h3>
        <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
          One recurring buy per stock (two if you add dip buys), started together. Your USDC for each plan is held by the order-book contract until each buy runs. You can cancel any plan and get the unspent USDC back. Stocks are only bought in regular US market hours (9:30 AM to 4:00 PM New York), never at weekends or on holidays.
        </p>
      </div>

      {paused && <p className="rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">Orders are paused right now. You can still cancel plans.</p>}
      {regionRestricted && <p className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">These orders aren&apos;t available in your region. You can still cancel existing plans.</p>}

      <div className={card}>
        <StepTitle n={1}>Start with a plan</StepTitle>
        <div role="group" aria-label="Ready-made plans" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {PLAN_PRESETS.map((p) => {
            const Icon = PRESET_ICONS[p.id] ?? CalendarClock;
            return (
            <button
              key={p.id}
              type="button"
              disabled={locked}
              aria-pressed={activePreset?.id === p.id}
              onClick={() => applyPreset(p)}
              className={`flex items-start gap-3 rounded-2xl border p-3 text-left transition disabled:opacity-50 sm:flex-col sm:gap-2 ${activePreset?.id === p.id ? "border-[var(--brand)] bg-[var(--brand-soft)] shadow-xs" : "border-[var(--border-subtle)] bg-[var(--surface-2)] hover:border-[var(--brand)]/50"}`}
            >
              <span aria-hidden className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${activePreset?.id === p.id ? "bg-[var(--select)] text-[var(--on-select)]" : "bg-[var(--surface)] text-[var(--brand-text)]"}`}>
                <Icon size={17} />
              </span>
              <span>
                <span className="block text-sm font-black text-[var(--ink)]">{p.label}</span>
                <span className="block text-[11px] text-[var(--ink-muted)]">{p.note}</span>
              </span>
            </button>
            );
          })}
        </div>
      </div>

      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StepTitle n={2}>Pick stocks and shares</StepTitle>
          <div className="flex gap-1.5">
            <button type="button" disabled={locked || rows.length === 0} onClick={() => setWeights(equalWeights(rows.length))} className="min-h-[32px] rounded-full border border-[var(--border-subtle)] px-3 text-[11px] font-bold text-[var(--ink-muted)] disabled:opacity-40">
              Equal split
            </button>
            {walletAddress && (
              <button type="button" disabled={locked} onClick={loadMix} className="min-h-[32px] rounded-full border border-[var(--border-subtle)] px-3 text-[11px] font-bold text-[var(--ink-muted)] disabled:opacity-40">
                Use my target mix
              </button>
            )}
          </div>
        </div>
        <ul className="space-y-1.5">
          {rows.map((r, i) => {
            const m = stockMarkets.find((x) => x.stockToken.toLowerCase() === r.stockToken.toLowerCase());
            const legs = composed.ok ? composed.plan.legs.filter((l) => l.symbol === m?.symbol) : [];
            return (
              <li key={r.stockToken} className="flex flex-wrap items-center gap-2">
                <span className="flex min-w-[96px] items-center gap-2 text-sm font-black text-[var(--ink)]">
                  <TokenLogo address={r.stockToken} symbol={m?.symbol ?? ""} size={24} />
                  {m?.symbol}
                </span>
                <input
                  aria-label={`${m?.symbol} share in percent`}
                  inputMode="decimal"
                  disabled={locked}
                  value={r.weight}
                  onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, weight: e.target.value.replace(/[^0-9.]/g, "").slice(0, 6) } : x)))}
                  className={`${field} w-20 text-center`}
                />
                <span className="text-xs text-[var(--ink-muted)]">%</span>
                {legs.map((leg) => (
                  <span key={leg.key} className="text-[11px] text-[var(--ink-muted)] max-sm:order-last max-sm:basis-full">
                    {leg.kind === "dip" ? "Dips: " : ""}
                    {usd(fromUnits(leg.amountPerBuy))} each buy · {usd(fromUnits(leg.total))} total{created.includes(leg.key) ? " · started" : ""}
                  </span>
                ))}
                <button type="button" aria-label={`Remove ${m?.symbol}`} disabled={locked} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:text-red-500 disabled:opacity-40">
                  <Trash2 size={14} />
                </button>
              </li>
            );
          })}
        </ul>
        {rows.length < MAX_BASKET_STOCKS && !locked && unused.length > 0 && (
          <div role="group" aria-label="Add a stock" className="flex flex-wrap gap-2">
            {unused.map((m) => (
              <button key={m.stockToken} type="button" onClick={() => addStock(m.stockToken)} title={m.name} className="flex min-h-[40px] items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-2)] py-1 pl-1.5 pr-3 text-xs font-bold text-[var(--ink)] transition hover:border-[var(--brand)]">
                <TokenLogo address={m.stockToken} symbol={m.symbol} size={26} />
                {m.symbol}
                <Plus size={13} aria-hidden className="text-[var(--brand-text)]" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={`${card} grid gap-3 space-y-0 sm:grid-cols-2`}>
        <div className="sm:col-span-2">
          <StepTitle n={3}>Set the budget and rhythm</StepTitle>
        </div>
        <label className="space-y-1 text-xs font-bold text-[var(--ink-soft)]">
          Total budget (USDC)
          <input inputMode="decimal" disabled={locked} value={budget} placeholder="100" onChange={(e) => setBudget(e.target.value.replace(/[^0-9.]/g, "").slice(0, 10))} className={`${field} w-full`} />
          <span className="block text-[11px] font-normal text-[var(--ink-muted)]">{walletAddress ? `Wallet: ${usd(fromUnits(quoteBalance))}` : "Try any amount. Your balance is checked after you connect."}</span>
        </label>
        <label className="space-y-1 text-xs font-bold text-[var(--ink-soft)]">
          Number of buys (1 to 365)
          <input inputMode="numeric" disabled={locked} value={buysInput} onChange={(e) => setBuysInput(e.target.value.replace(/\D/g, "").slice(0, 3))} className={`${field} w-full`} />
        </label>
        <div className="space-y-1 sm:col-span-2">
          <span className="text-xs font-bold text-[var(--ink-soft)]">How often</span>
          <div role="radiogroup" aria-label="How often" className="flex flex-wrap gap-1.5">
            {FREQUENCIES.map((f) => (
              <button key={f.seconds} type="button" role="radio" aria-checked={freq === f.seconds} disabled={locked} onClick={() => setFreq(f.seconds)} className={`min-h-[36px] rounded-full border px-3.5 text-xs font-bold disabled:opacity-60 ${freq === f.seconds ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--ink-muted)]"}`}>
                {f.label}
              </button>
            ))}
          </div>
        </div>
        {PLAN_RULES_ENABLED && (
          <div className="space-y-1.5 sm:col-span-2">
            <span className="text-xs font-bold text-[var(--ink-soft)]">When should it buy?</span>
            <div role="radiogroup" aria-label="Time of day" className="grid gap-1.5 sm:grid-cols-3">
              {BUY_TIMES.map((t) => (
                <button key={t.id} type="button" role="radio" aria-checked={buyTime === t.id} disabled={locked} onClick={() => setBuyTime(t.id)} className={`min-h-[44px] rounded-xl border px-3 py-2 text-left disabled:opacity-60 ${buyTime === t.id ? "border-[var(--brand)] bg-[var(--brand-soft)]" : "border-[var(--border-subtle)] bg-[var(--surface-2)]"}`}>
                  <span className="block text-xs font-bold text-[var(--ink)]">{t.label}</span>
                  <span className="block text-[11px] text-[var(--ink-muted)]">{t.note}</span>
                </button>
              ))}
            </div>
            {freq >= 604_800 && (
              <div role="radiogroup" aria-label="Day" className="flex flex-wrap gap-1.5">
                {([["any", "Any trading day"], [1, "Mondays"], [5, "Fridays"]] as const).map(([d, label]) => (
                  <button key={d} type="button" role="radio" aria-checked={buyDay === d} disabled={locked} onClick={() => setBuyDay(d)} className={`min-h-[36px] rounded-full border px-3.5 text-xs font-bold disabled:opacity-60 ${buyDay === d ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--ink-muted)]"}`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            <p className="text-[11px] text-[var(--ink-muted)]">
              {nextAt ? `First chance to buy: ${localWhen(nextAt)} (your time). ` : ""}
              It buys at the pool price in that window, which is not the exchange&apos;s opening or closing price. Holidays are skipped, and so is &ldquo;Before the close&rdquo; on 1 PM early-close days.
              {rules ? " Your wallet signs one extra message per plan (no gas)." : ""}
            </p>
          </div>
        )}
        <div className="space-y-1.5 sm:col-span-2">
          <label className="flex items-center gap-2 text-xs font-bold text-[var(--ink-soft)]">
            <input type="checkbox" disabled={locked} checked={dipOn} onChange={(e) => setDipOn(e.target.checked)} /> Keep part of the budget to buy dips
          </label>
          {dipOn && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                Keep
                <input aria-label="Percent of budget kept for dips" inputMode="numeric" disabled={locked} value={dipShare} onChange={(e) => setDipShare(e.target.value.replace(/\D/g, "").slice(0, 2))} className={`${field} w-16 text-center`} />
                % and buy with it only when a price is
                <input aria-label="How far below today's price" inputMode="decimal" disabled={locked} value={dipBelow} onChange={(e) => setDipBelow(e.target.value.replace(/[^0-9.]/g, "").slice(0, 4))} className={`${field} w-16 text-center`} />
                % below today&apos;s.
              </div>
              <p className="text-[11px] text-[var(--ink-muted)]">
                This makes a second plan for each stock, so you confirm twice as many times. The dip price is fixed in dollars when you start: if a stock never drops that far, that money waits in the contract until you cancel the plan.
              </p>
            </>
          )}
        </div>
        <label className="space-y-1 text-xs font-bold text-[var(--ink-soft)] sm:col-span-2">
          Optional: skip buys while a price is more than this % above today&apos;s price
          <input inputMode="decimal" disabled={locked} value={ceilingPct} placeholder="no limit" onChange={(e) => setCeilingPct(e.target.value.replace(/[^0-9.]/g, "").slice(0, 5))} className={`${field} w-32`} />
          <span className="block text-[11px] font-normal text-[var(--ink-muted)]">Fixed in dollars when you start (today&apos;s price plus this %). If a stock rises past it, its buys wait, they are not lost.</span>
          {ceilingError && <span role="alert" className="block text-[11px] font-semibold text-amber-600">{ceilingError}</span>}
        </label>
      </div>

      </div>

      <aside aria-label="Your plan" className="min-w-0 space-y-3 lg:sticky lg:top-24">
      {!(rows.length > 0 && budgetUnits > 0n) && (
        <div className={card}>
          <h4 className="text-sm font-black text-[var(--ink)]">Your plan appears here</h4>
          <ol className="space-y-2 text-xs text-[var(--ink-muted)]">
            <li>1. Pick a rhythm, or keep weekly buys.</li>
            <li>2. Add one or more stocks.</li>
            <li>3. Enter a budget to see each buy before you start.</li>
          </ol>
        </div>
      )}

      {rows.length > 0 && budgetUnits > 0n && (
        composed.ok ? (
          <div className={`${card} text-xs text-[var(--ink-muted)]`}>
            <p className="text-base font-black text-[var(--ink)]">
              {usd(fromUnits(composed.plan.totalCommitted))} across {rows.length} stock{rows.length === 1 ? "" : "s"}
              {dipOn ? ` (${composed.plan.legs.length} plans)` : ""}
            </p>
            <ul className="space-y-2" aria-label="What each plan buys">
              {composed.plan.legs.map((leg) => (
                <li key={leg.key} className="space-y-1">
                  <span className="flex items-center justify-between gap-2 font-bold text-[var(--ink)]">
                    <span className="flex items-center gap-2">
                      <TokenLogo address={leg.stockToken} symbol={leg.symbol} size={20} />
                      {leg.symbol}
                      {leg.kind === "dip" ? " · dips" : ""}
                    </span>
                    <span className="tabular-nums">{usd(fromUnits(leg.amountPerBuy))} each</span>
                  </span>
                  <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
                    <span className="block h-full rounded-full bg-[var(--brand)]" style={{ width: `${Number((leg.total * 100n) / (composed.plan.totalCommitted || 1n))}%` }} />
                  </span>
                </li>
              ))}
            </ul>
            <p>
              {buys} buy{buys === 1 ? "" : "s"} each, one every {FREQUENCIES.find((f) => f.seconds === freq)?.word}, over {durationText(composed.plan.durationSec)}. {nextAt ? `The first buy can run ${localWhen(nextAt)} (your time).` : "The first buy runs at the next open market hour."}{dipOn ? " Dip buys also wait for the lower price." : ""}
            </p>
            <p>
              Keeper fee about {usd(keeperFeeUsd(composed.plan.totalCommitted, keeperFeeBps))} in total ({(keeperFeeBps / 100).toFixed(2)}% of what is bought), plus the pool&apos;s own trading fee and price impact on each buy.
            </p>
            {composed.plan.unspent > 0n && <p>{usd(fromUnits(composed.plan.unspent))} of rounding stays in your wallet.</p>}
            {composed.plan.warnings.map((w) => (
              <p key={w} className="font-semibold text-amber-600 dark:text-amber-300">{w}</p>
            ))}
            <p>Spreading a lump sum over time usually does not earn more than investing it at once. Vanguard compared investing at once with spreading over three months: after one year, investing at once was ahead about two thirds of the time. Spreading smooths out the price you pay. Prices can fall.</p>
          </div>
        ) : (
          <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
            {composed.error}
          </p>
        )
      )}

      {message && <p role="status" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold text-[var(--ink)]">{message}</p>}

      {!walletAddress && onConnectWallet && (
        <button type="button" onClick={onConnectWallet} className="min-h-[46px] w-full rounded-xl bg-[var(--brand)] text-sm font-bold text-white">
          Connect wallet to start this plan
        </button>
      )}

      {walletAddress && composed.ok && remaining.length > 0 && !blocked && (
        <div className="space-y-2">
          {!rules && <HoldFirstBuyToggle checked={holdFirst} onChange={setHoldFirst} disabled={running} />}
          {needsApproval ? (
            <button type="button" disabled={txSubmitting || running} onClick={() => void approve()} className="min-h-[46px] w-full rounded-xl bg-[var(--brand)] text-sm font-bold text-white disabled:opacity-50">
              {txSubmitting ? "Confirm in your wallet…" : `Step 1: approve ${usd(fromUnits(remainingTotal))} USDC`}
            </button>
          ) : confirming ? (
            <div role="alertdialog" aria-label="Confirm plans" className="space-y-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3">
              <p className="text-xs font-bold text-[var(--ink)]">
                This starts {remaining.length} plan{remaining.length === 1 ? "" : "s"} and moves {usd(fromUnits(remainingTotal))} USDC into the order-book contract. Your wallet asks you to confirm each one.
              </p>
              <p className="text-[11px] text-[var(--ink-muted)]">If one fails, it stops. The plans already started keep running and the rest are not started.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => void start()} className="min-h-[40px] flex-1 rounded-xl bg-[var(--brand)] text-sm font-bold text-white">Confirm and start</button>
                <button type="button" onClick={() => setConfirming(false)} className="min-h-[40px] rounded-xl border border-[var(--border-subtle)] px-4 text-sm font-bold text-[var(--ink-soft)]">Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={running || !!ceilingError} onClick={() => setConfirming(true)} className="min-h-[46px] w-full rounded-xl bg-[var(--brand)] text-sm font-bold text-white disabled:opacity-50">
              {created.length > 0 ? `Continue: start the other ${remaining.length}` : `Start ${remaining.length} plan${remaining.length === 1 ? "" : "s"}`}
            </button>
          )}
          {running && (
            <p role="status" className="flex items-center gap-2 text-xs font-bold text-[var(--ink)]">
              <Loader2 size={14} className="animate-spin" /> Starting plans… confirm each one in your wallet.
            </p>
          )}
        </div>
      )}
      {created.length > 0 && !running && (
        <button type="button" onClick={reset} className="text-xs font-bold text-[var(--ink-muted)] underline">Start a new basket plan</button>
      )}

      </aside>

      {walletAddress && (
        <div className="min-w-0 lg:col-span-2">
        <MyPlansPanel plans={plans} markets={marketStates} quoteSymbol={config.quoteToken.symbol} quoteDecimals={config.quoteToken.decimals} onCancelPlan={cancelDca} isSubmitting={txSubmitting} rulesCtx={{ chainId, orderBook: config.orderBook, owner: walletAddress, sign: limitOrders.signMessage }} />
        </div>
      )}
    </div>
  );
}
