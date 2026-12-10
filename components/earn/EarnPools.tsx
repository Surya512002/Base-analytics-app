"use client";

import { useCallback, useEffect, useState } from "react";
import { erc20Abi, formatUnits, parseUnits, type Address, type PublicClient } from "viem";
import { Check, ExternalLink, Loader2, ShieldCheck } from "lucide-react";
import ProfileBox, { CELL, CELLS, PILL, PILL_MAIN } from "@/components/profile/ProfileBox";
import { useCompliance } from "@/hooks/useCompliance";
import type { EarnPosition, EarnVault } from "@/lib/earn/base-earn";
import { simulateBatchAtomically } from "@/lib/lending/aave-v4/simulate";
import type { ConnectionType } from "@/lib/types/wallet";
import { createBasePublicClient, createBatchedBaseReadClient } from "@/lib/utils/base-rpc";
import { sendAppTransactions, walletBatchesCalls } from "@/lib/utils/send-app-tx";
import { finalizeAppTransactionBatch, type ContractCall } from "@/lib/utils/tx";

const pct = (bps: number | null) => (bps == null ? "—" : `${(bps / 100).toFixed(2)}%`);
const money = (n: number | null) => (n == null ? "—" : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(0)}K` : `$${n.toFixed(0)}`);
const wait = (v: EarnVault) => (v.withdrawal === "instant" ? "Any time" : v.waitSeconds ? `Waits about ${Math.max(1, Math.round(v.waitSeconds / 86400))} days` : "Waits in a queue");
const amountText = (raw: string, d: number, symbol: string) => `${Number(formatUnits(BigInt(raw), d)).toLocaleString("en-US", { maximumFractionDigits: 4 })} ${symbol}`;
const scan = (a: string) => `https://basescan.org/address/${a}`;

type Run = { kind: "idle" } | { kind: "working" | "error"; text: string } | { kind: "done"; text: string; hash: string };
type Open = { id: string; action: "deposit" | "withdraw" } | null;

/**
 * Earn: Base's approved vaults in one list. Compare any of them side by side and deposit or withdraw from here.
 * Every number is Base's live figure or a dash; every transaction is checked on our server and simulated before
 * the wallet is asked.
 */
export default function EarnPools({ walletAddress, connType, onRequestConnect }: { walletAddress: string | null; connType: ConnectionType | null; onRequestConnect?: () => void }) {
  const compliance = useCompliance();
  const restricted = !compliance.status.features["stocks.lend"] || (compliance.isRestricted && !compliance.canEnter);
  const [vaults, setVaults] = useState<EarnVault[] | null>(null);
  const [positions, setPositions] = useState<EarnPosition[]>([]);
  const [failed, setFailed] = useState(false);
  const [compare, setCompare] = useState<string[]>([]);
  const [open, setOpen] = useState<Open>(null);
  const [amount, setAmount] = useState("");
  const [balance, setBalance] = useState<{ id: string; raw: bigint } | null>(null);
  const [run, setRun] = useState<Run>({ kind: "idle" });

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/earn/base${walletAddress ? `?address=${walletAddress}` : ""}`, { cache: "no-store" });
      const j = (await res.json()) as { vaults?: EarnVault[]; positions?: EarnPosition[] };
      if (!res.ok || !j.vaults) throw new Error();
      setVaults(j.vaults);
      setPositions(j.positions ?? []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [walletAddress]);
  useEffect(() => {
    void load();
  }, [load]);

  const vault = open ? vaults?.find((v) => v.id === open.id) ?? null : null;
  // The wallet's balance of the token being deposited, read from Base when the form opens.
  useEffect(() => {
    if (!vault || open?.action !== "deposit" || !walletAddress) return;
    let alive = true;
    void (createBatchedBaseReadClient() as PublicClient)
      .readContract({ address: vault.asset.address as Address, abi: erc20Abi, functionName: "balanceOf", args: [walletAddress as Address] })
      .then((raw) => alive && setBalance({ id: vault.id, raw }))
      .catch(() => alive && setBalance(null));
    return () => {
      alive = false;
    };
  }, [vault, open?.action, walletAddress]);

  const held = (id: string) => positions.find((p) => p.vaultId === id && BigInt(p.assets || "0") > BigInt(0)) ?? null;
  const usdcIn = positions.reduce((sum, p) => {
    const v = vaults?.find((x) => x.id === p.vaultId);
    return v?.asset.symbol === "USDC" ? sum + Number(formatUnits(BigInt(p.assets || "0"), 6)) : sum;
  }, 0);
  const heldCount = positions.filter((p) => BigInt(p.assets || "0") > BigInt(0)).length;

  const typed = (() => {
    if (!vault || !/^\d*\.?\d*$/.test(amount) || amount === "" || amount === ".") return null;
    try {
      const raw = parseUnits(amount, vault.asset.decimals);
      return raw > BigInt(0) ? raw : null;
    } catch {
      return null;
    }
  })();

  const send = async () => {
    if (!vault || !open || typed == null) return;
    if (!walletAddress || !connType) return setRun({ kind: "error", text: "Connect your wallet first." });
    const user = walletAddress as Address;
    try {
      setRun({ kind: "working", text: "Checking every step…" });
      const res = await fetch("/api/earn/base", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: open.action, address: user, vaultId: vault.id, assets: typed.toString() }),
      });
      const j = (await res.json()) as { calls?: { to: `0x${string}`; data: `0x${string}` }[]; error?: string };
      if (!res.ok || !j.calls) return setRun({ kind: "error", text: j.error ?? "Nothing was sent. Try again." });
      const batch = finalizeAppTransactionBatch(j.calls.map((c): ContractCall => ({ to: c.to, data: c.data, value: BigInt(0) })));
      const sim = await simulateBatchAtomically(user, batch);
      if (!sim.ok) return setRun({ kind: "error", text: `${sim.reason} Nothing was sent.` });
      const oneStep = await walletBatchesCalls(connType);
      setRun({ kind: "working", text: oneStep ? "Confirm in your wallet…" : `Confirm each step in your wallet (${batch.length} in total)…` });
      const hash = await sendAppTransactions(connType, walletAddress, batch, { atomicBatch: oneStep });
      setRun({ kind: "working", text: "Waiting for Base to confirm…" });
      const receipt = await createBasePublicClient().waitForTransactionReceipt({ hash: hash as `0x${string}` });
      if (receipt.status !== "success") return setRun({ kind: "error", text: "The transaction was reverted on Base." });
      setRun({ kind: "done", text: open.action === "deposit" ? "Deposited. It starts earning now." : "Withdrawn to your wallet.", hash });
      setAmount("");
      await load();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setRun({ kind: "error", text: /reject|denied|cancel|4001/i.test(text) ? "You cancelled in your wallet." : text.split("\n")[0]!.slice(0, 200) });
    }
  };

  const toggleCompare = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-3)));
  const startAction = (id: string, action: "deposit" | "withdraw") => {
    if (!walletAddress) return onRequestConnect?.();
    setOpen(open?.id === id && open.action === action ? null : { id, action });
    setAmount("");
    setRun({ kind: "idle" });
  };
  const picked = (vaults ?? []).filter((v) => compare.includes(v.id));
  const best = (vaults ?? []).reduce<number | null>((m, v) => (v.apy7dBps != null && (m == null || v.apy7dBps > m) ? v.apy7dBps : m), null);

  return (
    <div className="space-y-5">
      <section aria-labelledby="earn-title" className="pulse-surface pulse-solid w-full min-w-0 p-4 sm:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 id="earn-title" className="text-2xl font-black leading-tight sm:text-3xl">Earn</h1>
            <p className="pt-1 text-sm text-[var(--ink-soft)]">Put your tokens in pools Base has approved, or use Smart deposit to fill a stock pool with just USDC, ETH or the stock. You deposit and withdraw from your own wallet.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a href="#smart-deposit" className={PILL}>Smart deposit</a>
            <a href="#lending-view-tabs" className={PILL}>Borrow and more</a>
            <a href="#earn-pools" className={PILL_MAIN}>Deposit</a>
          </div>
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-[var(--border-subtle)] pt-5 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-[var(--ink-soft)]">Your deposits</dt>
            <dd className="text-lg font-black tabular-nums">{!walletAddress ? "Connect to see" : vaults == null ? "…" : heldCount === 0 ? "None yet" : usdcIn > 0 ? `$${usdcIn.toFixed(2)} USDC` : `${heldCount} pool${heldCount > 1 ? "s" : ""}`}</dd>
          </div>
          <div>
            <dt className="text-[var(--ink-soft)]">Best rate now</dt>
            <dd className="text-lg font-black tabular-nums text-[var(--success-text)]">{vaults == null ? (failed ? "—" : "…") : best == null ? "—" : `${pct(best)} a year`}</dd>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <dt className="text-[var(--ink-soft)]">Pools Base approved</dt>
            <dd className="text-lg font-black tabular-nums">{vaults == null ? (failed ? "—" : "…") : vaults.length}</dd>
          </div>
        </dl>
      </section>

      <div id="earn-pools" className="scroll-mt-24">
        <ProfileBox title="Pools you can deposit in" note="Live rates from Base. Rates change and are never promised. Tap Compare on two pools to see them side by side.">
          {failed && (
            <p role="status" className="text-xs text-[var(--ink-muted)]">
              Base Earn isn&apos;t answering right now.{" "}
              <button type="button" onClick={() => void load()} className="min-h-11 cursor-pointer font-bold underline">Try again</button>
            </p>
          )}
          {vaults == null && !failed && <p role="status" className="text-xs text-[var(--ink-muted)]">Loading pools…</p>}
          {vaults && (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {vaults.map((v) => {
                const mine = held(v.id);
                const isOpen = open?.id === v.id;
                return (
                  <li key={v.id} className="py-4 first:pt-0 last:pb-0">
                    <div className="grid grid-cols-2 items-center gap-3 sm:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto]">
                      <div className="col-span-2 min-w-0 sm:col-span-1">
                        <p className="truncate text-sm font-bold text-[var(--ink)]">{v.name}</p>
                        <p className="text-xs text-[var(--ink-muted)]">
                          <span className="capitalize">{v.provider}</span>, you deposit {v.asset.symbol}
                        </p>
                        {v.checked ? (
                          <a href={scan(v.vaultAddress)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center gap-1 text-xs font-bold text-[var(--success-text)] hover:underline">
                            <ShieldCheck size={13} aria-hidden /> Contract checked on Base <ExternalLink size={11} aria-hidden />
                          </a>
                        ) : (
                          <p className="text-xs font-bold text-[var(--warning-text)]">Not checked by us yet, so it can&apos;t be used here</p>
                        )}
                      </div>
                      <Figure label="Yearly rate (7 days)" value={pct(v.apy7dBps)} accent />
                      <Figure label="Total deposited" value={money(v.tvlUsd)} />
                      <Figure label="Withdraw" value={wait(v)} />
                      <div className="col-span-2 flex flex-wrap gap-2 sm:col-span-1 sm:justify-end">
                        <button type="button" aria-pressed={compare.includes(v.id)} onClick={() => toggleCompare(v.id)} className={`${PILL} cursor-pointer ${compare.includes(v.id) ? "!border-[var(--brand)] text-[var(--brand-text)]" : ""}`}>
                          {compare.includes(v.id) && <Check size={13} aria-hidden />} Compare
                        </button>
                        {mine && v.withdrawal === "instant" && v.checked && (
                          <button type="button" onClick={() => startAction(v.id, "withdraw")} className={`${PILL} cursor-pointer`}>Withdraw</button>
                        )}
                        {v.checked && !v.paused && (
                          <button type="button" onClick={() => startAction(v.id, "deposit")} className={`${PILL_MAIN} cursor-pointer`}>Deposit</button>
                        )}
                      </div>
                    </div>
                    {mine && <p className="pt-2 text-xs font-bold text-[var(--ink)]">You have {amountText(mine.assets, v.asset.decimals, v.asset.symbol)} here</p>}
                    {v.paused && <p className="pt-2 text-xs text-[var(--ink-muted)]">Deposits are paused by the pool.</p>}

                    {isOpen && vault && (
                      <div className="mt-4 space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] p-4 text-xs text-[var(--ink-muted)]">
                        <p className="font-bold text-[var(--ink)]">{open.action === "deposit" ? `Deposit ${v.asset.symbol} into ${v.name}` : `Withdraw ${v.asset.symbol} from ${v.name}`}</p>
                        {open.action === "deposit" && restricted ? (
                          <p>New deposits aren&apos;t available in your region. Withdrawing still works.</p>
                        ) : (
                          <>
                            <div className="flex flex-wrap gap-2">
                              <input
                                value={amount}
                                onChange={(e) => setAmount(e.target.value.trim())}
                                inputMode="decimal"
                                placeholder={`${v.asset.symbol} amount`}
                                aria-label={`${v.asset.symbol} amount`}
                                className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] outline-none focus:border-[var(--brand)]"
                              />
                              {open.action === "deposit" && balance?.id === v.id && balance.raw > BigInt(0) && (
                                <button type="button" onClick={() => setAmount(formatUnits(balance.raw, v.asset.decimals))} className={`${PILL} cursor-pointer`}>Max</button>
                              )}
                              {open.action === "withdraw" && mine && (
                                <button type="button" onClick={() => setAmount(formatUnits(BigInt(mine.assets), v.asset.decimals))} className={`${PILL} cursor-pointer`}>All</button>
                              )}
                              <button type="button" disabled={typed == null || run.kind === "working"} onClick={() => void send()} className={`${PILL_MAIN} cursor-pointer disabled:cursor-not-allowed disabled:opacity-50`}>
                                {run.kind === "working" && <Loader2 size={13} className="animate-spin" aria-hidden />}
                                {open.action === "deposit" ? "Deposit" : "Withdraw"}
                              </button>
                            </div>
                            {open.action === "deposit" && (
                              <p>
                                In your wallet: {balance?.id === v.id ? amountText(balance.raw.toString(), v.asset.decimals, v.asset.symbol) : "—"}.{" "}
                                {v.withdrawal === "instant" ? "You can take it back any time while the pool has free cash." : `${wait(v)} to take it back.`}
                              </p>
                            )}
                            {open.action === "withdraw" && <p>Allows up to 0.5% price move while it goes through.</p>}
                            <p>Not a bank deposit: nobody insures it, and a contract fault could lose it. You approve exactly this amount, nothing more.</p>
                          </>
                        )}
                        {run.kind !== "idle" && (
                          <p role="status" className={`font-bold ${run.kind === "error" ? "text-[var(--danger-text)]" : run.kind === "done" ? "text-[var(--success-text)]" : "text-[var(--ink)]"}`}>
                            {run.text}{" "}
                            {run.kind === "done" && (
                              <a href={`https://basescan.org/tx/${run.hash}`} target="_blank" rel="noopener noreferrer" className="underline">See it on BaseScan</a>
                            )}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </ProfileBox>
      </div>

      {picked.length > 0 && (
      <div id="earn-compare" className="scroll-mt-24">
        <ProfileBox title="Compare" note={picked.length < 2 ? "Pick one more pool to compare." : `${picked.length} pools side by side`}>
          {picked.length >= 2 && (
            <dl className={`${CELLS} ${picked.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
              {picked.map((v) => (
                <div key={v.id} className={CELL}>
                  <dt className="text-sm font-bold text-[var(--ink)]">{v.name}</dt>
                  <dd className="text-xs capitalize text-[var(--ink-muted)]">{v.provider}</dd>
                  <dd className="pt-2 text-xs text-[var(--ink-muted)]">You deposit <span className="font-bold text-[var(--ink)]">{v.asset.symbol}</span></dd>
                  <dd className="text-xs text-[var(--ink-muted)]">7-day rate <span className="font-bold text-[var(--ink)]">{pct(v.apy7dBps)}</span></dd>
                  <dd className="text-xs text-[var(--ink-muted)]">30-day rate <span className="font-bold text-[var(--ink)]">{pct(v.apy30dBps)}</span></dd>
                  <dd className="text-xs text-[var(--ink-muted)]">Deposited <span className="font-bold text-[var(--ink)]">{money(v.tvlUsd)}</span></dd>
                  <dd className="text-xs text-[var(--ink-muted)]">Withdraw <span className="font-bold text-[var(--ink)]">{wait(v)}</span></dd>
                  <dd className="text-xs text-[var(--ink-muted)]">Checked <span className="font-bold text-[var(--ink)]">{v.checked ? "Yes" : "No"}</span></dd>
                </div>
              ))}
            </dl>
          )}
        </ProfileBox>
      </div>
      )}
    </div>
  );
}

function Figure({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-[var(--ink-muted)]">{label}</p>
      <p className={`text-sm font-black tabular-nums ${accent ? "text-[var(--success-text)]" : "text-[var(--ink)]"}`}>{value}</p>
    </div>
  );
}
