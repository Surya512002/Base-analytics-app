"use client";

import { useCallback, useEffect, useState } from "react";
import { formatUnits, type Address, type PublicClient } from "viem";
import { Loader2, PiggyBank } from "lucide-react";
import { useCompliance } from "@/hooks/useCompliance";
import { simulateBatchAtomically } from "@/lib/lending/aave-v4/simulate";
import { buildUsdcDeposit, buildUsdcWithdraw, parseUsdc, readUsdcAccount, readUsdcMarket, type UsdcAccount, type UsdcMarket } from "@/lib/lending/idle-usdc";
import type { ConnectionType } from "@/lib/types/wallet";
import { createBatchedBaseReadClient, createBasePublicClient } from "@/lib/utils/base-rpc";
import { sendAppTransactions, walletBatchesCalls } from "@/lib/utils/send-app-tx";
import { finalizeAppTransactionBatch, type ContractCall } from "@/lib/utils/tx";

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const units = (raw: bigint) => Number(formatUnits(raw, 6));
const button = "min-h-11 cursor-pointer rounded-xl px-4 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50";

type Run = { kind: "idle" } | { kind: "working" | "error"; text: string } | { kind: "done"; text: string; hash: string };

/** Cash from a sale earns nothing in a wallet. This lends it on Aave and brings it back, from here. */
export default function IdleUsdc({ walletAddress, connType, version = 0, onChanged }: { walletAddress: string | null; connType: ConnectionType | null; version?: number; onChanged?: () => void }) {
  const compliance = useCompliance();
  const [market, setMarket] = useState<UsdcMarket | null>(null);
  const [read, setRead] = useState<{ user: string; account: UsdcAccount } | null>(null);
  const [failed, setFailed] = useState(false);
  const [amount, setAmount] = useState("");
  const [run, setRun] = useState<Run>({ kind: "idle" });
  const account = read && read.user === walletAddress ? read.account : null;
  const restricted = !compliance.status.features["stocks.lend"] || (compliance.isRestricted && !compliance.canEnter);

  const load = useCallback(async () => {
    try {
      const client = createBatchedBaseReadClient() as PublicClient;
      const m = await readUsdcMarket(client);
      setMarket(m);
      if (walletAddress) setRead({ user: walletAddress, account: await readUsdcAccount(client, walletAddress as Address, m.aToken) });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [walletAddress]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const typed = parseUsdc(amount);
  const busy = run.kind === "working";

  const send = async (build: (user: Address, fresh: UsdcAccount) => ContractCall[], done: string) => {
    if (!walletAddress || !connType || !market) return setRun({ kind: "error", text: "Reconnect your wallet first." });
    const user = walletAddress as Address;
    try {
      setRun({ kind: "working", text: "Checking every step on Base…" });
      // Read again so the balance and approval are current at the moment of sending.
      const batch = finalizeAppTransactionBatch(build(user, await readUsdcAccount(createBatchedBaseReadClient() as PublicClient, user, market.aToken)));
      const sim = await simulateBatchAtomically(user, batch);
      if (!sim.ok) return setRun({ kind: "error", text: `${sim.reason} Nothing was sent.` });
      const oneStep = await walletBatchesCalls(connType);
      setRun({ kind: "working", text: oneStep || batch.length === 1 ? "Confirm in your wallet…" : `Confirm each step in your wallet (${batch.length} in total)…` });
      const hash = await sendAppTransactions(connType, walletAddress, batch, { atomicBatch: oneStep });
      setRun({ kind: "working", text: "Waiting for Base to confirm…" });
      const receipt = await createBasePublicClient().waitForTransactionReceipt({ hash: hash as `0x${string}` });
      if (receipt.status !== "success") return setRun({ kind: "error", text: "The transaction was reverted on Base." });
      setRun({ kind: "done", text: done, hash });
      setAmount("");
      onChanged?.();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setRun({ kind: "error", text: /reject|denied|cancel|4001/i.test(text) ? "You cancelled in your wallet." : text.split("\n")[0]!.slice(0, 200) });
    }
    await load();
  };

  const wallet = account ? units(account.walletRaw) : null;
  const deposited = account ? units(account.depositedRaw) : null;
  const yearly = market && wallet != null && wallet >= 1 ? (wallet * market.ratePct) / 100 : null;

  return (
    <section id="idle-usdc" aria-label="Earn on idle USDC" className="scroll-mt-20 space-y-3 rounded-3xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4 text-xs text-[var(--ink-muted)] sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-black text-[var(--ink)]">
          <PiggyBank size={16} aria-hidden className="text-[var(--brand-text)]" /> Earn on idle USDC
        </h3>
        <span className="shrink-0 text-right tabular-nums">
          <span className="block text-sm font-black text-[var(--ink)]">{market ? `${market.ratePct.toFixed(2)}%` : failed ? "—" : "…"}</span>
          <span className="block text-[11px]">a year, changes</span>
        </span>
      </div>
      <p>
        Cash from a sale earns nothing in your wallet. Deposit it into Aave V3 on Base, where borrowers pay interest on it. It isn&apos;t a bank deposit: nobody insures it, a contract fault could lose it, and you can only withdraw while Aave has free USDC
        {market ? ` (${usd(market.availableUsdc)} now)` : ""}.
      </p>

      {failed && <p role="status">Couldn&apos;t read Aave just now. <button type="button" onClick={() => void load()} className="min-h-11 cursor-pointer font-bold underline">Try again</button></p>}

      {!walletAddress ? (
        <p className="font-bold">Connect a wallet to see your USDC.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 tabular-nums">
            <div>
              <dt>In your wallet</dt>
              <dd className="text-sm font-black text-[var(--ink)]">{wallet == null ? "—" : usd(wallet)}</dd>
              {yearly != null && <dd className="text-[11px]">about {usd(yearly)} a year at today&apos;s rate</dd>}
            </div>
            <div>
              <dt>Earning on Aave</dt>
              <dd className="text-sm font-black text-[var(--ink)]">{deposited == null ? "—" : usd(deposited)}</dd>
              {deposited != null && deposited > 0 && <dd className="text-[11px]">interest is added to this figure</dd>}
            </div>
          </dl>
          {account?.hasLoan && <p className="font-bold text-amber-700 dark:text-amber-300">You have a loan on Aave V3: a deposit also counts as security for it and could be taken if the loan is liquidated.</p>}
          {account && market && (account.walletRaw > BigInt(0) || account.depositedRaw > BigInt(0)) && (
            <div className="flex flex-wrap gap-2">
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                inputMode="decimal"
                placeholder="USDC amount"
                aria-label="USDC amount"
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 text-sm text-[var(--ink)]"
              />
              <button type="button" onClick={() => setAmount(formatUnits(account.walletRaw, 6))} disabled={busy || account.walletRaw === BigInt(0)} className={`${button} border border-[var(--border-subtle)] text-[var(--ink)]`}>
                All
              </button>
              <button
                type="button"
                disabled={busy || restricted || !market.open || typed == null || typed > account.walletRaw}
                onClick={() => void send((u, fresh) => buildUsdcDeposit(u, typed!, fresh), `Deposited ${usd(units(typed!))}.`)}
                className={`${button} bg-[var(--brand)] text-white`}
              >
                Deposit
              </button>
              {account.depositedRaw > BigInt(0) && (
                <button
                  type="button"
                  disabled={busy || (typed != null && typed > account.depositedRaw) || (amount.trim() !== "" && typed == null)}
                  onClick={() => void send((u, fresh) => buildUsdcWithdraw(u, typed, fresh), typed ? `Withdrew ${usd(units(typed))}.` : "Withdrew everything.")}
                  className={`${button} border border-[var(--brand)] text-[var(--brand-text)]`}
                >
                  {typed ? "Withdraw" : "Withdraw all"}
                </button>
              )}
            </div>
          )}
          {account && account.walletRaw === BigInt(0) && account.depositedRaw === BigInt(0) && <p>No USDC in this wallet yet.</p>}
          {restricted && <p>New deposits aren&apos;t available in your region. Withdrawing still works.</p>}
          {market && !market.open && <p>Aave isn&apos;t taking new USDC deposits right now.</p>}
        </>
      )}
      {run.kind !== "idle" && (
        <p role="status" className={`flex items-center gap-2 font-bold ${run.kind === "error" ? "text-[var(--danger-text)]" : "text-[var(--ink)]"}`}>
          {run.kind === "working" && <Loader2 size={13} aria-hidden className="animate-spin" />}
          {run.text}
          {run.kind === "done" && <a href={`https://basescan.org/tx/${run.hash}`} target="_blank" rel="noreferrer" className="underline">BaseScan</a>}
        </p>
      )}
    </section>
  );
}
