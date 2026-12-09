"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Circle, Copy, ExternalLink, Gift, Hourglass, ListChecks, Loader2, RefreshCcw, Trophy, XCircle } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import ClickSpark from "@/components/ui/motion/ClickSpark";
import ClaimHero, { ClaimedBurst } from "./ClaimHero";
import { TaskIcon } from "./task-meta";
import { encodeContractCall } from "@/lib/utils/tx";
import { DROPS_EXPLORER } from "@/lib/drops/network";
import { sendAppTransactions } from "@/lib/utils/send-app-tx";
import { BASE_DROPS_ABI } from "@/lib/drops/abi";
import { DROPS_CHAIN_ID, DROPS_CONTRACT, emptyClaimArgs, explainDropError, fromUnits, signCode, signLink, type ParsedDropLink } from "@/lib/drops/client";
import {
  type RaffleView,
  dropsApi,
  ensureSignedIn,
  isSet,
  readDropView,
  readWalletStatus,
  tokenMeta,
  type ConnType,
  type DropView,
  type Progress,
  type PublicDefinition,
  type PublicTask,
} from "./drops-api";
import LinkedAccounts from "./LinkedAccounts";
import { Card, Field, Notice, Pill, btnPrimary, btnSecondary, inputCls, untilText, useNow, TRUST_LABEL } from "./ui";

/** A drop's claim page: who sent it, what it pays, the rules, the task checklist and the claim button. */
export default function DropClaim({
  link,
  address,
  connType,
  onRequestConnect,
}: {
  link: ParsedDropLink & { id: string };
  address: string | null;
  connType: ConnType;
  onRequestConnect: () => void;
}) {
  const id = useMemo(() => BigInt(link.id), [link.id]);
  const [drop, setDrop] = useState<DropView | null | undefined>(undefined);
  const [meta, setMeta] = useState({ symbol: "", decimals: 18 });
  const [def, setDef] = useState<PublicDefinition | null>(null);
  const [status, setStatus] = useState<{ blocker: string; nextClaimAt: number; claims: number } | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [inputs, setInputs] = useState<Record<string, string | string[]>>({});
  const [checking, setChecking] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [claimed, setClaimed] = useState<string | null>(null);
  const [raffle, setRaffle] = useState<RaffleView | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const now = useNow();
  const reduce = useReducedMotion();
  const [claimTx, setClaimTx] = useState("");
  // Invite links carry ?ref=<wallet>; it is only emitted onchain (for referral counts).
  const [referrer] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const r = new URLSearchParams(window.location.search).get("ref");
    return r && /^0x[0-9a-fA-F]{40}$/.test(r) ? r.toLowerCase() : null;
  });

  const loadDrop = useCallback(async () => {
    try {
      const d = await readDropView(id);
      setDrop(d);
      if (d) setMeta(await tokenMeta(d.token));
      if (d && isSet(d.ticketSigner)) setDef((await dropsApi.definition(link.id)).definition);
    } catch {
      setDrop(null);
    }
  }, [id, link.id]);

  const loadWallet = useCallback(async () => {
    if (!address || !drop) return;
    setStatus(await readWalletStatus(id, address as `0x${string}`).catch(() => null));
    if (def?.raffle) setRaffle(await dropsApi.raffle(link.id, address).catch(() => null));
    if (isSet(drop.ticketSigner) && def) {
      try {
        setProgress(await dropsApi.progress(link.id, address));
        setNeedsSignIn(false);
      } catch (e) {
        if ((e as { requiresAuth?: boolean }).requiresAuth) setNeedsSignIn(true);
      }
    }
  }, [address, drop, def, id, link.id]);

  useEffect(() => {
    void loadDrop();
  }, [loadDrop]);
  useEffect(() => {
    void loadWallet();
  }, [loadWallet]);

  if (drop === undefined) {
    return (
      <Card>
        <div className="h-24 rounded-2xl bg-[var(--surface-2)] animate-pulse" aria-busy="true" />
      </Card>
    );
  }
  if (!drop) {
    return (
      <Card>
        <Notice tone="error">{DROPS_CONTRACT ? "This drop doesn't exist." : "Drops aren't live on this deployment yet."}</Notice>
      </Card>
    );
  }

  const usesTasks = isSet(drop.ticketSigner);
  const needsLink = isSet(drop.linkSigner);
  const needsCode = isSet(drop.codesRoot);
  const fmt = (v: bigint) => `${fromUnits(v, meta.decimals)} ${meta.symbol}`;
  const left = drop.maxClaimsTotal ? Math.max(0, drop.maxClaimsTotal - drop.claimedCount) : null;
  // The drop's own state comes first: a closed / ended / empty drop can't be claimed whatever the link holds.
  const dropState: "closed" | "ended" | "empty" | "paused" | "soon" | "live" = drop.closed
    ? "closed"
    : now >= drop.expiresAt
      ? "ended"
      : left === 0 || drop.budget < drop.amountPerClaim
        ? "empty"
        : drop.paused
          ? "paused"
          : drop.unlockAt > now
            ? "soon"
            : "live";
  const stateNotice: Record<Exclude<typeof dropState, "live">, string> = {
    closed: "This drop was closed by its creator. What was left went back to them.",
    ended: "This drop has ended.",
    empty: "Everything in this drop has been claimed.",
    paused: "The creator paused this drop for now. Check back later.",
    soon: `This drop opens in ${untilText(drop.unlockAt, now)}.`,
  };
  const missingSecret = dropState === "live" && ((needsLink && !link.linkKey) || (needsCode && !link.codeKey));

  const signIn = async () => {
    if (!address) return onRequestConnect();
    setError("");
    try {
      await ensureSignedIn(address, connType);
      await loadWallet();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
    }
  };

  const check = async (task: PublicTask) => {
    if (!address) return onRequestConnect();
    setChecking(task.id);
    setError("");
    try {
      const v = inputs[task.id];
      const submission =
        task.type === "x_post"
          ? { url: v }
          : task.type === "quiz"
            ? { answers: v }
            : task.type === "secret_word"
              ? { answer: v }
              : task.type === "live_code"
                ? { code: v }
                : task.type === "review"
                  ? { content: v }
                  : undefined;
      await dropsApi.checkTask(link.id, address, task.id, submission);
      setProgress(await dropsApi.progress(link.id, address));
    } catch (e) {
      if ((e as { requiresAuth?: boolean }).requiresAuth) setNeedsSignIn(true);
      setError(e instanceof Error ? e.message : "Check failed");
    } finally {
      setChecking("");
    }
  };

  const claim = async () => {
    if (!address) return onRequestConnect();
    if (!DROPS_CONTRACT) return;
    setError("");
    try {
      const args = emptyClaimArgs();
      if (needsLink) {
        if (!link.linkKey) throw new Error("This link is missing its key. Ask the sender for the full link.");
        args.linkSig = await signLink(link.linkKey, DROPS_CONTRACT, id, address);
      }
      if (needsCode) {
        if (!link.codeKey) throw new Error("This gift card link is missing its code.");
        const { privateKeyToAccount } = await import("viem/accounts");
        args.code = privateKeyToAccount(link.codeKey).address;
        args.codeProof = link.codeProof;
        args.codeSig = await signCode(link.codeKey, DROPS_CONTRACT, id, address);
      }
      if (isSet(drop.allowlistRoot)) {
        const { proof } = await dropsApi.allowlistProof(link.id, address);
        if (proof) args.allowlistProof = proof;
        else if (!isSet(drop.gate)) throw new Error("Your wallet isn't on this drop's list.");
      }
      if (usesTasks) {
        setBusy("Checking your tasks…");
        await ensureSignedIn(address, connType);
        const proof =
          def?.rewards?.mode === "split"
            ? {
                linkSig: needsLink ? args.linkSig : undefined,
                code: needsCode ? args.code : undefined,
                codeProof: needsCode ? args.codeProof : undefined,
                codeSig: needsCode ? args.codeSig : undefined,
              }
            : undefined;
        const { ticket } = await dropsApi.ticket(link.id, address, proof);
        args.amount = BigInt(ticket.amount);
        args.deadline = BigInt(ticket.deadline);
        args.ticket = ticket.ticket;
      }
      if (referrer && referrer !== address.toLowerCase()) args.referrer = referrer as `0x${string}`;
      setBusy("Confirm in your wallet…");
      const call = encodeContractCall(DROPS_CONTRACT, BASE_DROPS_ABI, "claim", [id, args]);
      const hash = await sendAppTransactions(connType ?? "injected", address, [call], { targetChainId: DROPS_CHAIN_ID });
      setBusy("Waiting for confirmation…");
      if (/^0x[0-9a-fA-F]{64}$/.test(String(hash))) setClaimTx(`${DROPS_EXPLORER}/tx/${hash}`);
      try {
        const { dropsClient } = await import("./drops-api");
        await dropsClient().waitForTransactionReceipt({ hash: hash as `0x${string}`, timeout: 120_000 });
      } catch {
        /* bundle id: the balance updates shortly */
      }
      setClaimed(fmt(args.amount > BigInt(0) ? args.amount : drop.amountPerClaim));
      if (def?.rewards?.mode === "split") void dropsApi.claimed(link.id, address).catch(() => undefined);
      await loadDrop();
      await loadWallet();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/[a-z]/.test(msg) && !/revert|execution|0x/i.test(msg) ? msg : explainDropError(msg));
    } finally {
      setBusy("");
    }
  };

  const ev = progress?.evaluation;
  const blocker = status?.blocker ?? "";
  const accountProviders = (["x", "discord", "telegram"] as const).filter((p) =>
    activeTasks.some((t) =>
      p === "x" ? t.type === "x_account" || t.type === "x_post" : p === "discord" ? t.type === "discord_member" : t.type === "telegram_member"
    )
  );
  const activeTasks = def ? def.tasks.filter((t) => t.activeNow !== false) : [];
  const upcomingTasks = def ? def.tasks.filter((t) => t.activeNow === false && t.days && t.days.from > (def.day ?? 1)) : [];
  const noTasksAtAll = Boolean(def) && def!.tasks.length === 0;
  const taskTotal = activeTasks.length;
  const taskDone = activeTasks.filter((t) => progress?.results[t.id]?.status === "passed").length;
  const isSplit = def?.rewards?.mode === "split";
  const raffleBlocks = Boolean(def?.raffle) && !raffle?.result?.won;
  const canClaim = dropState === "live" && Boolean(address) && !blocker && !missingSecret && (!usesTasks || ev?.eligible || noTasksAtAll) && !raffleBlocks;
  const inviteLink =
    address && typeof window !== "undefined"
      ? `${window.location.origin}${window.location.pathname}?ref=${address.toLowerCase()}${window.location.hash}`
      : "";

  const enterRaffle = async () => {
    if (!address) return onRequestConnect();
    setError("");
    try {
      setBusy("Entering…");
      await ensureSignedIn(address, connType);
      await dropsApi.enterRaffle(link.id, address);
      setRaffle(await dropsApi.raffle(link.id, address));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't enter");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <ClaimHero
        id={link.id}
        amount={isSplit ? "A random share" : def?.rewards?.mode === "random" ? `Up to ${fmt(drop.maxAmountPerClaim > BigInt(0) ? drop.maxAmountPerClaim : drop.amountPerClaim)}` : fmt(drop.amountPerClaim)}
        liveNote={isSplit ? `between ${fmt(drop.amountPerClaim)} and ${fmt(drop.maxAmountPerClaim > BigInt(0) ? drop.maxAmountPerClaim : drop.amountPerClaim)}` : undefined}
        day={def?.day}
        message={drop.message}
        senderLabel={drop.senderLabel}
        creator={drop.creator}
        state={dropState}
        claimed={drop.claimedCount}
        total={drop.maxClaimsTotal || null}
        escrow={fmt(drop.budget)}
        expiresAt={drop.expiresAt}
        unlockAt={drop.unlockAt}
        now={now}
        rules={{
          perWallet: drop.maxClaimsPerWallet,
          cooldownH: Math.round(drop.cooldown / 3600),
          perDay: drop.maxClaimsPerPeriod,
          locked: drop.committed,
          codes: needsCode,
          holders: isSet(drop.gate),
          list: isSet(drop.allowlistRoot),
        }}
      />

      {usesTasks && def && dropState === "live" && !noTasksAtAll && taskTotal > 0 && (
        <ClaimSteps
          steps={[
            { label: `Finish tasks${taskTotal ? ` (${taskDone}/${taskTotal})` : ""}`, done: Boolean(ev?.eligible) },
            ...(def.raffle ? [{ label: "Win the raffle", done: Boolean(raffle?.result?.won) }] : []),
            { label: "Claim", done: Boolean(claimed) },
          ]}
        />
      )}

      {usesTasks && def && accountProviders.length > 0 && (
        <LinkedAccounts address={address} connType={connType} providers={accountProviders} title="Link your accounts for these tasks" />
      )}

      {usesTasks && def && !noTasksAtAll && (
        <Card>
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-black text-[var(--ink)]">
              <ListChecks size={18} className="text-[var(--brand-text)]" /> {def.day && (upcomingTasks.length > 0 || def.tasks.some((t) => t.days)) ? `Today's tasks · Day ${def.day}` : "Tasks"}
            </h3>
            {ev && (
              <Pill tone={ev.eligible ? "ok" : "warn"}>
                {ev.eligible ? "All done" : `${taskDone}/${taskTotal} done`}
                {ev.points ? ` · ${ev.points} pts` : ""}
              </Pill>
            )}
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-2)]" aria-hidden>
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-[var(--brand)] to-emerald-400"
              initial={false}
              animate={{ width: `${taskTotal ? Math.round((taskDone / taskTotal) * 100) : 0}%` }}
              transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 120, damping: 20 }}
            />
          </div>
          {needsSignIn && (
            <div className="space-y-2">
              <Notice>Sign in with your wallet to check tasks (one free signature).</Notice>
              <button type="button" className={btnPrimary} onClick={() => void signIn()}>
                Sign in
              </button>
            </div>
          )}
          {!address && <Notice>Connect your wallet to start the tasks.</Notice>}
          {taskTotal === 0 && (
            <Notice tone="warn">There&apos;s no task scheduled for today, so nothing can be claimed right now. Check back tomorrow.</Notice>
          )}
          <ul className="space-y-3">
            {activeTasks.map((t) => {
              const r = progress?.results[t.id];
              const icon =
                r?.status === "passed" ? (
                  <CheckCircle2 size={18} className="text-emerald-500" />
                ) : r?.status === "pending" ? (
                  <Hourglass size={18} className="text-amber-500" />
                ) : r?.status === "failed" ? (
                  <XCircle size={18} className="text-red-500" />
                ) : (
                  <Circle size={18} className="text-[var(--ink-dim)]" />
                );
              const code = progress?.extras[t.id]?.code;
              return (
                <li
                  key={t.id}
                  className={`space-y-2.5 rounded-2xl border p-3.5 transition-colors ${
                    r?.status === "passed" ? "border-emerald-500/30 bg-emerald-500/5" : "border-[var(--border-subtle)] bg-[var(--surface)]"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <TaskIcon type={t.type} size={16} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[var(--ink)]">{t.title}</p>
                      <div className="flex flex-wrap gap-1 mt-1">
                        {!t.required && <Pill>optional{t.points ? ` · +${t.points} pts` : ""}</Pill>}
                        {t.repeat && <Pill>every claim</Pill>}
                        {t.group && <Pill>either/or: {t.group}</Pill>}
                        {t.trust && <Pill>{TRUST_LABEL[t.trust] ?? t.trust}</Pill>}
                      </div>
                      {r?.message && <p className="text-xs text-[var(--ink-muted)] mt-1">{r.message}</p>}
                    </div>
                    <span className="mt-0.5 shrink-0">{icon}</span>
                  </div>

                  {t.type === "x_post" && code && (
                    <div className="space-y-2">
                      <p className="text-xs text-[var(--ink-muted)]">
                        Post publicly on X including <strong className="font-mono text-[var(--ink)]">{code}</strong>
                        {t.config.mention ? ` and mention @${String(t.config.mention)}` : ""}
                        {t.config.mustInclude ? ` and "${String(t.config.mustInclude)}"` : ""}, then paste the link.
                      </p>
                      <a
                        className={btnSecondary}
                        target="_blank"
                        rel="noopener noreferrer"
                        href={`https://x.com/intent/post?text=${encodeURIComponent(
                          [t.config.mention ? `@${String(t.config.mention)}` : "", t.config.mustInclude ? String(t.config.mustInclude) : "", code].filter(Boolean).join(" ")
                        )}`}
                      >
                        <ExternalLink size={14} /> Post on X
                      </a>
                      <input className={inputCls} placeholder="https://x.com/you/status/…" value={String(inputs[t.id] ?? "")} onChange={(e) => setInputs((s) => ({ ...s, [t.id]: e.target.value }))} />
                    </div>
                  )}
                  {t.type === "quiz" && Array.isArray(t.config.questions) && (
                    <div className="space-y-2">
                      {(t.config.questions as string[]).map((q, i) => (
                        <Field key={i} label={q}>
                          <input
                            className={inputCls}
                            value={(inputs[t.id] as string[] | undefined)?.[i] ?? ""}
                            onChange={(e) =>
                              setInputs((s) => {
                                const arr = [...((s[t.id] as string[] | undefined) ?? (t.config.questions as string[]).map(() => ""))];
                                arr[i] = e.target.value;
                                return { ...s, [t.id]: arr };
                              })
                            }
                          />
                        </Field>
                      ))}
                    </div>
                  )}
                  {t.type === "secret_word" && (
                    <Field label={t.config.hint ? `Hint: ${String(t.config.hint)}` : "Secret word"}>
                      <input className={inputCls} value={String(inputs[t.id] ?? "")} onChange={(e) => setInputs((s) => ({ ...s, [t.id]: e.target.value }))} />
                    </Field>
                  )}
                  {t.type === "live_code" && (
                    <Field label={t.config.place ? `Code shown at ${String(t.config.place)}` : "6-digit event code"}>
                      <input
                        className={inputCls}
                        inputMode="numeric"
                        maxLength={6}
                        value={String(inputs[t.id] ?? "")}
                        onChange={(e) => setInputs((s) => ({ ...s, [t.id]: e.target.value.replace(/\D/g, "") }))}
                      />
                    </Field>
                  )}
                  {t.type === "review" && r?.status !== "pending" && (
                    <Field label={String(t.config.instructions ?? "Your submission")}>
                      <input
                        className={inputCls}
                        value={String(inputs[t.id] ?? "")}
                        placeholder={t.config.kind === "text" ? "" : "https://…"}
                        onChange={(e) => setInputs((s) => ({ ...s, [t.id]: e.target.value }))}
                      />
                    </Field>
                  )}
                  {t.type === "referrals" && inviteLink && (
                    <div className="flex gap-2">
                      <input readOnly className={inputCls} value={inviteLink} onFocus={(e) => e.currentTarget.select()} />
                      <button
                        type="button"
                        className={btnSecondary}
                        onClick={() =>
                          void navigator.clipboard.writeText(inviteLink).then(() => {
                            setCopiedInvite(true);
                            setTimeout(() => setCopiedInvite(false), 1500);
                          })
                        }
                      >
                        <Copy size={14} /> {copiedInvite ? "Copied" : "Copy invite"}
                      </button>
                    </div>
                  )}

                  {r?.status !== "passed" && (
                    <button type="button" className={`${r?.status === "failed" ? btnSecondary : btnPrimary} w-full sm:w-auto`} disabled={checking === t.id || !address} onClick={() => void check(t)}>
                      {checking === t.id ? <Loader2 size={14} className="animate-spin" /> : <RefreshCcw size={14} />}
                      {t.needsSubmission ? "Submit" : "Check"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {upcomingTasks.length > 0 && (
            <div className="space-y-1.5 rounded-2xl border border-dashed border-[var(--border-subtle)] p-3">
              <p className="text-xs font-black text-[var(--ink)]">Coming up</p>
              <ul className="space-y-1">
                {upcomingTasks.slice(0, 6).map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
                    <span className="truncate">{t.title}</span>
                    <Pill>{t.days ? (t.days.from === t.days.to ? `Day ${t.days.from}` : `Days ${t.days.from}–${t.days.to}`) : ""}</Pill>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )}

      {def?.raffle && (
        <Card>
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-base font-black text-[var(--ink)]">
              <Trophy size={18} className="text-amber-500" /> Raffle
            </h3>
            <Pill tone="brand">
              {def.raffle.winners} winner{def.raffle.winners === 1 ? "" : "s"}
            </Pill>
          </div>
          {!raffle?.result ? (
            <>
              <p className="text-sm text-[var(--ink-soft)]">
                Finish the tasks, then enter. {raffle ? `${raffle.entrants} entered so far. ` : ""}
                {now < def.raffle.drawAt ? `Draw in ${untilText(def.raffle.drawAt, now)}.` : "Drawing soon."}
              </p>
              {raffle?.entered ? (
                <Notice tone="ok">You&apos;re in. Come back after the draw.</Notice>
              ) : (
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={!address || !ev?.eligible || now >= def.raffle.drawAt || Boolean(busy)}
                  onClick={() => void enterRaffle()}
                >
                  Enter raffle
                </button>
              )}
            </>
          ) : raffle.result.won ? (
            <Notice tone="ok">You won! Claim below.</Notice>
          ) : (
            <Notice>
              Drawn: {raffle.result.winners.length} winners from {raffle.result.entrants} entries. This wallet wasn&apos;t picked this time.
            </Notice>
          )}
          {def.raffle.commit && (
            <p className="text-[11px] text-[var(--ink-muted)] break-all">
              Fairness: the draw uses a secret committed before entries opened ({def.raffle.commit.slice(0, 14)}…)
              {raffle?.result ? ` plus block #${raffle.result.blockNumber}. Seed: ${raffle.result.seed}` : " plus a future block hash."}
            </p>
          )}
        </Card>
      )}

      <Card>
        {progress?.streak && progress.streak.next > 1 && (
          <Notice tone="ok">
            Day {progress.streak.next} streak: +{((progress.streak.multiplierBps - 10_000) / 100).toFixed(0)}% on this claim.
          </Notice>
        )}
        {claimed ? (
          <ClaimedBurst amount={claimed} explorerTx={claimTx || undefined} />
        ) : (
          <>
            {dropState !== "live" && <Notice tone={dropState === "paused" || dropState === "soon" ? "warn" : "info"}>{stateNotice[dropState]}</Notice>}
            {missingSecret && <Notice tone="error">This link is missing its key. Ask the sender for the full link.</Notice>}
            {address && blocker && (
              <Notice tone="warn">
                {blocker === "Cooldown active" && status?.nextClaimAt
                  ? `You can claim again in ${untilText(status.nextClaimAt, now)}.`
                  : explainDropError(blocker)}
              </Notice>
            )}
            {address && status && status.claims > 0 && !blocker && <Notice>You&apos;ve claimed {status.claims} time{status.claims === 1 ? "" : "s"}.</Notice>}
            {error && <Notice tone="error">{error}</Notice>}
            {dropState !== "live" && dropState !== "paused" && dropState !== "soon" ? null : address ? (
              <>
                <ClickSpark>
                  <button type="button" className={`${btnPrimary} min-h-[56px] w-full text-base shadow-lg shadow-[var(--brand)]/25`} disabled={!canClaim || Boolean(busy)} onClick={() => void claim()}>
                    {busy ? (
                      <>
                        <Loader2 size={18} className="animate-spin" /> {busy}
                      </>
                    ) : (
                      <>
                        <Gift size={18} /> {def?.rewards?.mode === "random" ? "Claim your lucky amount" : `Claim ${fmt(ev && ev.amount !== "0" ? BigInt(ev.amount) : drop.amountPerClaim)}`}
                      </>
                    )}
                  </button>
                </ClickSpark>
                {!busy && usesTasks && !noTasksAtAll && !ev?.eligible && <p className="text-center text-xs text-[var(--ink-muted)]">{progress?.noTaskToday ? "No task today — check back tomorrow." : "Finish the tasks above to unlock the claim."}</p>}
                {isSplit && !busy && <p className="text-center text-xs text-[var(--ink-muted)]">Your share is picked when you tap Claim and is yours for 30 minutes.</p>}
              </>
            ) : (
              <button type="button" className={`${btnPrimary} min-h-[56px] w-full text-base`} onClick={onRequestConnect}>
                Connect wallet to claim
              </button>
            )}
            <p className="text-[11px] text-[var(--ink-muted)]">
              Funds come straight from the drop&apos;s escrow contract on Base. Your claim proof only works for your wallet.
            </p>
          </>
        )}
      </Card>
    </div>
  );
}

/** "Finish tasks → Win the raffle → Claim" so claimers see the path. */
function ClaimSteps({ steps }: { steps: Array<{ label: string; done: boolean }> }) {
  const current = steps.findIndex((st) => !st.done);
  return (
    <ol className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-2 no-scrollbar" aria-label="How to claim">
      {steps.map((st, i) => {
        const active = i === current;
        return (
          <li key={st.label} className="flex min-w-0 shrink-0 items-center gap-1 sm:flex-1">
            <span
              className={`flex min-h-[36px] w-full items-center gap-2 rounded-xl px-2.5 text-xs font-bold ${
                st.done ? "text-emerald-600 dark:text-emerald-400" : active ? "bg-[var(--brand-soft)] text-[var(--ink)]" : "text-[var(--ink-muted)]"
              }`}
              aria-current={active ? "step" : undefined}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-black ${
                  st.done ? "bg-emerald-500 text-white" : active ? "bg-[var(--select)] text-[var(--on-select)]" : "bg-[var(--surface-2)]"
                }`}
              >
                {st.done ? "✓" : i + 1}
              </span>
              <span className="whitespace-nowrap">{st.label}</span>
            </span>
            {i < steps.length - 1 && <span aria-hidden className="h-px w-3 shrink-0 bg-[var(--border-subtle)]" />}
          </li>
        );
      })}
    </ol>
  );
}
