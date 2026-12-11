"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatUnits, parseUnits, type Address } from "viem";
import { AlertTriangle, HandCoins, Loader2 } from "lucide-react";
import StockRiskModal from "@/components/compliance/StockRiskModal";
import TokenLogo from "@/components/ui/TokenLogo";
import { useCompliance } from "@/hooks/useCompliance";
import { readBorrowAccount, type useIndexBorrow } from "@/hooks/useIndexBorrow";
import { INDEX_HREF } from "@/lib/constants/destinations";
import { AAVE_V4_RESERVES } from "@/lib/lending/aave-v4/constants";
import type { AaveV4StockMarket } from "@/lib/lending/aave-v4/read";
import { MIN_BORROW_USD, borrowProblem, buildIndexBorrowCalls, buildRepayAndUnlockCalls, previewBorrow, repayAmountRaw, stressTest } from "@/lib/lending/aave-v4/index-borrow";
import { SAFE_HEALTH_FACTOR, coveringRiskPremium, healthLevel, withRiskPremium } from "@/lib/lending/aave-v4/math";
import { simulateBatchAtomically } from "@/lib/lending/aave-v4/simulate";
import type { ConnectionType } from "@/lib/types/wallet";
import { createBasePublicClient } from "@/lib/utils/base-rpc";
import { sendAppTransactions, walletBatchesCalls } from "@/lib/utils/send-app-tx";
import { finalizeAppTransactionBatch, type ContractCall } from "@/lib/utils/tx";

const USDC = AAVE_V4_RESERVES.USDC.address as Address;
const card = "space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 sm:p-5";
const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const tokens = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals));
const hfTone = { none: "", safe: "text-[var(--success-text)]", watch: "text-amber-600 dark:text-amber-400", danger: "text-[var(--danger-text)]", blocked: "text-[var(--danger-text)]" } as const;

type Run = { kind: "idle" } | { kind: "working"; text: string } | { kind: "done"; text: string; hash: string } | { kind: "error"; text: string };

/**
 * Borrow USDC against the stocks you hold, all locked in one go, with the risk shown before anything is
 * signed: health factor, how far prices may fall, and a stress test. Repaying and unlocking is one
 * button too, and stays available where new borrowing isn't.
 */
export default function IndexBorrowCard({ walletAddress, connType, preferred, borrow: data }: { walletAddress: string; connType: ConnectionType | null; preferred: string[] | null; borrow: ReturnType<typeof useIndexBorrow> }) {
  const compliance = useCompliance();
  const { overview, account, failed, refresh } = data;
  const [unticked, setUnticked] = useState<string[] | null>(null);
  const [amount, setAmount] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const restricted = !compliance.status.features["stocks.lend"] || (compliance.isRestricted && !compliance.canEnter);
  const busy = run.kind === "working";
  const loaded = Boolean(overview && account);
  // The profile's Borrow button links here; the card fills in after the page, so scroll once it has.
  useEffect(() => {
    if (loaded && window.location.hash === "#borrow") document.getElementById("borrow")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [loaded]);

  if (!overview || !account) {
    return (
      <div className={card}>
        <h3 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
          <HandCoins size={15} aria-hidden /> Borrow against your index
        </h3>
        <p className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
          {failed ? "Couldn't read the lending market. Reload to try again." : (
            <>
              <Loader2 size={13} aria-hidden className="animate-spin" /> Reading the lending market…
            </>
          )}
        </p>
      </div>
    );
  }

  const open = (s: AaveV4StockMarket) => !s.paused && !s.frozen;
  const held = account.stocks.filter((s) => s.walletRaw > BigInt(0) && open(s));
  // Start with the index's stocks ticked (without an index, everything held), skipping dust under $1.
  const startUnticked = held.filter((s) => (preferred && !preferred.includes(s.symbol)) || tokens(s.walletRaw, s.decimals) * s.priceUsd < 1).map((s) => s.symbol);
  const off = unticked ?? startUnticked;
  const chosen = held.filter((s) => !off.includes(s.symbol));
  const locked = account.stocks.filter((s) => s.lockedRaw > BigInt(0));
  const debt = tokens(account.debtRaw, 6);
  const unusable = (preferred ?? []).filter((sym) => !overview.stocks.some((s) => s.symbol === sym));

  // Everything that would be locked once the plan runs: what already is, plus the ticked holdings.
  const lines = account.stocks.map((s) => {
    const adding = chosen.some((c) => c.symbol === s.symbol);
    const raw = s.lockedRaw + (adding ? s.walletRaw : BigInt(0));
    return { usd: tokens(raw, s.decimals) * s.priceUsd, collateralFactor: s.collateralFactor, riskPremium: s.riskPremium, on: raw > BigInt(0) && (adding || s.collateralOn) };
  });
  const limits = previewBorrow(lines, debt, 0, overview.usdc.availableUsd);
  const typed = amount ?? (limits.carefulUsd >= 1 ? limits.carefulUsd.toFixed(2) : "");
  const borrowUsd = typed === "" ? Number.NaN : Number(typed);
  const preview = previewBorrow(lines, debt, Number.isFinite(borrowUsd) ? borrowUsd : 0, overview.usdc.availableUsd);
  const problem = !overview.usdc.borrowable ? "The market isn't lending USDC right now." : borrowProblem({ locking: chosen.length, borrowUsd, preview });
  const level = healthLevel(preview.healthFactor);
  const apr = withRiskPremium(overview.usdc.borrowApr, coveringRiskPremium(lines, preview.debtUsd));
  const now = previewBorrow(account.stocks.map((s) => ({ usd: tokens(s.lockedRaw, s.decimals) * s.priceUsd, collateralFactor: s.collateralFactor, on: s.collateralOn && s.lockedRaw > BigInt(0) })), debt, 0, 0);
  const repayNeeds = account.debtRaw > BigInt(0) ? repayAmountRaw(account.debtRaw) : BigInt(0);
  const shortUsdc = account.usdcRaw < repayNeeds;

  /** Check the whole batch on live Base, then send it. `minHealth` guards a new loan. */
  const send = async (calls: ContractCall[], done: string, minHealth: number | null) => {
    if (!connType) return setRun({ kind: "error", text: "Reconnect your wallet first." });
    const user = walletAddress as Address;
    setRun({ kind: "working", text: "Checking every step on Base…" });
    const batch = finalizeAppTransactionBatch(calls);
    const sim = await simulateBatchAtomically(user, batch);
    if (!sim.ok) return setRun({ kind: "error", text: `${sim.reason} Nothing was sent.` });
    if (minHealth !== null && sim.healthFactor !== null && sim.healthFactor < minHealth) {
      return setRun({ kind: "error", text: `Aave's own check puts the health factor at ${sim.healthFactor.toFixed(2)}, too close to selling. Nothing was sent. Borrow less.` });
    }
    const oneStep = await walletBatchesCalls(connType);
    setRun({ kind: "working", text: oneStep ? "Confirm in your wallet…" : `Confirm each step in your wallet (${batch.length} in total)…` });
    // A browser wallet signs one call at a time; bundling them would act from the wrong account.
    const hash = await sendAppTransactions(connType, walletAddress, batch, { atomicBatch: oneStep });
    setRun({ kind: "working", text: "Waiting for Base to confirm…" });
    const receipt = await createBasePublicClient().waitForTransactionReceipt({ hash: hash as `0x${string}` });
    if (receipt.status !== "success") return setRun({ kind: "error", text: "The transaction was reverted on Base." });
    setRun({ kind: "done", text: done, hash });
    setReviewing(false);
    setAccepted(false);
    setAmount(null);
    await refresh();
  };
  const guard = (work: () => Promise<void>) => () =>
    void work().catch((e) => {
      const text = e instanceof Error ? e.message : String(e);
      setRun({ kind: "error", text: /reject|denied|cancel|4001/i.test(text) ? "You cancelled in your wallet. Check the figures above before trying again." : text.split("\n")[0]!.slice(0, 200) });
      void refresh();
    });

  const borrow = guard(async () => {
    // Re-read so approvals and balances are current at the moment of sending.
    const fresh = await readBorrowAccount(walletAddress as Address, overview);
    const stocks = chosen.map((c) => {
      const s = fresh.stocks.find((x) => x.symbol === c.symbol)!;
      return { address: s.address, reserveId: s.reserveId, amountRaw: s.walletRaw, needsApproval: s.allowanceRaw < s.walletRaw, collateralAlreadyOn: s.collateralOn };
    });
    const calls = buildIndexBorrowCalls({ user: walletAddress as Address, stocks: stocks.filter((s) => s.amountRaw > BigInt(0)), borrowRaw: parseUnits(borrowUsd.toFixed(2), 6) });
    await send(calls, `Borrowed ${money(borrowUsd)} USDC.`, SAFE_HEALTH_FACTOR - 0.1);
  });
  const close = guard(async () => {
    const fresh = await readBorrowAccount(walletAddress as Address, overview);
    const need = fresh.debtRaw > BigInt(0) ? repayAmountRaw(fresh.debtRaw) : BigInt(0);
    const calls = buildRepayAndUnlockCalls({
      user: walletAddress as Address,
      usdc: USDC,
      debtRaw: fresh.debtRaw,
      needsApproval: fresh.usdcAllowanceRaw < need,
      locked: fresh.stocks.map((s) => ({ reserveId: s.reserveId, amountRaw: s.lockedRaw })),
    });
    await send(calls, "Loan paid off and stocks returned to your wallet.", null);
  });

  return (
    <section id="borrow" aria-label="Borrow against your index" className={`${card} scroll-mt-24`}>
      <h3 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
        <HandCoins size={15} aria-hidden /> Borrow against your index
      </h3>
      <p className="text-xs text-[var(--ink-muted)]">
        Lock stocks as security and borrow USDC from Aave. They stay yours and come back when you repay. If their price falls too far, some are sold to repay the loan.
      </p>

      {(locked.length > 0 || debt > 0) && (
        <div className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-3 text-xs">
          <p className="font-bold text-[var(--ink)]">
            Locked now: {money(locked.reduce((s, x) => s + tokens(x.lockedRaw, x.decimals) * x.priceUsd, 0))} ({locked.map((s) => s.symbol).join(", ") || "none"})
          </p>
          <p className="text-[var(--ink)]">
            You owe <b>{money(debt)}</b>
            {now.healthFactor !== null && (
              <>
                {" "}· health <b className={hfTone[healthLevel(now.healthFactor)]}>{now.healthFactor.toFixed(2)}</b> · stocks could fall {Math.floor(now.dropToSellPct ?? 0)}% before some are sold
              </>
            )}
          </p>
          <button type="button" onClick={close} disabled={busy || shortUsdc} className="min-h-11 w-full cursor-pointer rounded-xl border border-[var(--brand)] text-sm font-bold text-[var(--brand-text)] disabled:cursor-not-allowed disabled:opacity-50">
            {debt > 0 ? "Repay everything and unlock" : "Unlock my stocks"}
          </button>
          {shortUsdc && <p className="text-[var(--danger-text)]">Repaying needs {money(tokens(repayNeeds, 6))} USDC; your wallet holds {money(tokens(account.usdcRaw, 6))}.</p>}
        </div>
      )}

      {restricted ? (
        <p role="alert" className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs font-bold text-[var(--ink)]">
          New borrowing against stocks isn&apos;t available in your region.
        </p>
      ) : held.length === 0 ? (
        <p className="text-xs text-[var(--ink-muted)]">
          {locked.length > 0 ? (limits.maxUsd >= MIN_BORROW_USD ? "No other stocks in your wallet to lock." : "No other stocks in your wallet, and nothing more to borrow safely against the locked ones.") : `To borrow, hold at least one of: ${overview.stocks.filter(open).map((s) => s.symbol).join(", ")}.`}{" "}
          <Link href={INDEX_HREF} className="font-bold text-[var(--brand-text)] underline">
            Build an index
          </Link>
        </p>
      ) : null}

      {!restricted && (held.length > 0 || (locked.length > 0 && limits.maxUsd >= MIN_BORROW_USD)) && (
        <>
          {held.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-bold text-[var(--ink)]">Stocks to lock (all you hold of each)</legend>
              {held.map((s) => (
                <label key={s.symbol} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-subtle)] px-3 text-xs">
                  <input type="checkbox" checked={!off.includes(s.symbol)} onChange={(e) => { setUnticked(e.target.checked ? off.filter((x) => x !== s.symbol) : [...off, s.symbol]); setAmount(null); setReviewing(false); }} />
                  <TokenLogo address={s.address} symbol={s.symbol} size={20} alt="" />
                  <span className="font-black text-[var(--ink)]">{s.symbol}</span>
                  <span className="flex-1 text-right tabular-nums text-[var(--ink-muted)]">
                    {money(tokens(s.walletRaw, s.decimals) * s.priceUsd)} · {s.collateralFactor}% counts as security
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {unusable.length > 0 && <p className="text-[11px] text-[var(--ink-muted)]">{unusable.join(", ")} can&apos;t be used as security in this market.</p>}

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="borrow-usd" className="text-xs font-bold text-[var(--ink)]">Borrow (USDC)</label>
            <input id="borrow-usd" inputMode="decimal" value={typed} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, "").replace(/(\..*?)\./g, "$1").slice(0, 9)); setReviewing(false); }} className="min-h-11 w-28 rounded-2xl border border-[var(--edge)] bg-[var(--surface-2)] px-2 text-center text-base font-black text-[var(--ink)] outline-none focus:border-[var(--brand)]" />
            {limits.carefulUsd >= 1 && (
              <button type="button" onClick={() => setAmount(limits.carefulUsd.toFixed(2))} className="min-h-9 cursor-pointer rounded-full border border-[var(--border-subtle)] px-3 text-[11px] font-bold text-[var(--ink)]">
                Careful {money(limits.carefulUsd)}
              </button>
            )}
            {limits.maxUsd >= 1 && (
              <button type="button" onClick={() => setAmount(limits.maxUsd.toFixed(2))} className="min-h-9 cursor-pointer rounded-full border border-[var(--border-subtle)] px-3 text-[11px] font-bold text-[var(--ink)]">
                Most {money(limits.maxUsd)}
              </button>
            )}
          </div>

          {preview.healthFactor !== null && (
            <>
              <dl className="grid grid-cols-2 gap-2 rounded-2xl border border-[var(--border-subtle)] p-3 text-xs tabular-nums">
                <dt className="text-[var(--ink-muted)]">Locked value</dt>
                <dd className="text-right font-bold text-[var(--ink)]">{money(preview.collateralUsd)}</dd>
                <dt className="text-[var(--ink-muted)]">Total owed after</dt>
                <dd className="text-right font-bold text-[var(--ink)]">{money(preview.debtUsd)}</dd>
                <dt className="text-[var(--ink-muted)]">Interest (changes)</dt>
                <dd className="text-right font-bold text-[var(--ink)]">{apr.toFixed(2)}% a year</dd>
                <dt className="text-[var(--ink-muted)]">Health factor (sold below 1)</dt>
                <dd className={`text-right font-bold ${hfTone[level]}`}>{preview.healthFactor.toFixed(2)}</dd>
                <dt className="text-[var(--ink-muted)]">Prices can fall</dt>
                <dd className={`text-right font-bold ${hfTone[level]}`}>{Math.floor(preview.dropToSellPct ?? 0)}% before selling</dd>
              </dl>
              {apr - overview.usdc.borrowApr >= 0.005 && (
                <p className="text-[11px] text-[var(--ink-muted)]">
                  The rate includes Aave&apos;s extra charge because part of this loan rests on a riskier stock. Without it: {overview.usdc.borrowApr.toFixed(2)}%.
                </p>
              )}
              <div className="rounded-2xl border border-[var(--border-subtle)] p-3">
                <p className="text-xs font-bold text-[var(--ink)]">If your locked stocks all fall…</p>
                <ul className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {stressTest(preview.power, preview.debtUsd).map((s) => (
                    <li key={s.dropPct} className={`rounded-xl border p-2 text-center text-[11px] font-bold ${s.sold ? "border-[var(--danger-text)] text-[var(--danger-text)]" : "border-[var(--border-subtle)] text-[var(--ink)]"}`}>
                      <span className="block text-sm">{s.dropPct}%</span>
                      {s.sold ? "Some are sold" : s.healthFactor! < 1.05 ? "On the edge" : `Safe · ${s.healthFactor!.toFixed(2)}`}
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}

          {problem ? (
            <p role="alert" className="flex items-start gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs font-bold text-[var(--ink)]">
              <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0" /> {problem}
            </p>
          ) : (
            <label className="flex items-start gap-2 rounded-2xl border border-[var(--border-subtle)] p-3 text-xs font-bold text-[var(--ink)]">
              <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5" />
              <span>I understand that if my stocks fall far enough, some are sold to repay the loan, and that the interest rate can change.</span>
            </label>
          )}

          {reviewing && !problem && accepted ? (
            <div role="group" aria-label="Approve the loan" className="space-y-2 rounded-2xl border border-[var(--brand)] p-3 text-xs">
              <p className="font-black text-[var(--ink)]">Approve the loan</p>
              <ol className="list-decimal space-y-0.5 pl-4 text-[var(--ink)]">
                {chosen.map((s) => (
                  <li key={s.symbol}>
                    Lock {tokens(s.walletRaw, s.decimals).toLocaleString("en-US", { maximumFractionDigits: 6 })} {s.symbol}
                  </li>
                ))}
                <li>Borrow {money(borrowUsd)} USDC to your wallet</li>
              </ol>
              <p className="text-[var(--ink-muted)]">Smart wallets confirm once. Browser wallets ask to approve each stock, then once more to lock them and borrow. If you stop part way, nothing is locked.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => compliance.guardStockAction("enter", borrow, (reason) => setRun({ kind: "error", text: reason }))} disabled={busy} className="btn-primary flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl text-sm font-bold disabled:opacity-50">
                  {busy && <Loader2 size={15} aria-hidden className="animate-spin" />} Approve and borrow
                </button>
                <button type="button" onClick={() => setReviewing(false)} disabled={busy} className="min-h-11 cursor-pointer rounded-2xl border border-[var(--edge)] px-4 text-sm font-bold text-[var(--ink)]">
                  Back
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setReviewing(true)} disabled={Boolean(problem) || !accepted || busy} className="btn-primary min-h-12 w-full cursor-pointer rounded-2xl text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50">
              Review the loan
            </button>
          )}
        </>
      )}

      {run.kind !== "idle" && (
        <p role="status" className={`flex items-start gap-2 text-xs font-bold ${run.kind === "error" ? "text-[var(--danger-text)]" : run.kind === "done" ? "text-[var(--success-text)]" : "text-[var(--ink)]"}`}>
          {run.kind === "working" && <Loader2 size={14} aria-hidden className="mt-0.5 shrink-0 animate-spin" />}
          <span>
            {run.text}{" "}
            {run.kind === "done" && (
              <a href={`https://basescan.org/tx/${run.hash}`} target="_blank" rel="noopener noreferrer" className="underline">
                View on BaseScan
              </a>
            )}
          </span>
        </p>
      )}
      <p className="text-[11px] text-[var(--ink-muted)]">The loan is with Aave, not Base Analytics. Not investment advice.</p>
      <StockRiskModal isOpen={compliance.modalOpen} onClose={compliance.closeModal} onAcknowledge={compliance.acknowledge} issuerTermsUrl={compliance.status.issuerTermsUrl} />
    </section>
  );
}
