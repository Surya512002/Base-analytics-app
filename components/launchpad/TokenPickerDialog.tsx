"use client";

import { knownErc20Decimals } from "@/lib/launchpad/erc20-meta";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Search, X } from "lucide-react";
import {
  COMMON_BASE_TOKENS,
  searchCommonTokens,
  type CommonToken,
} from "@/lib/launchpad/common-tokens";
import { resolveTokenByAddress } from "@/lib/api/launchpad-client";
import { commonTokenToCounter, enrichSwapCounter } from "@/lib/launchpad/token-logo";
import TokenIcon from "@/components/swap/TokenIcon";
import { isVerifiedBaseToken } from "@/lib/swap/verified-tokens";
import VerifiedBadge from "@/components/ui/VerifiedBadge";

/** Either native ETH or any Base ERC-20. */
export type SwapCounter =
  | { kind: "eth"; isUnverified?: boolean; isVerified?: boolean; name?: string; liquidityUsd?: number | null }
  | {
      kind: "token";
      address: string;
      symbol: string;
      decimals: number;
      imageUrl?: string;
      isUnverified?: boolean;
      isVerified?: boolean;
      name?: string;
      liquidityUsd?: number | null;
    };

export const ETH_COUNTER: SwapCounter = { kind: "eth", isVerified: true, isUnverified: false };

export function counterSymbol(counter?: SwapCounter | null): string {
  if (!counter) return "";
  return counter.kind === "eth" ? "ETH" : (counter.symbol || "TOKEN");
}

export function counterDecimalsOf(counter?: SwapCounter | null): number {
  if (!counter || counter.kind === "eth") return 18;
  const known = counter.address ? knownErc20Decimals(counter.address) : null;
  if (known != null) return known; // a stock's 8 wins over a guessed 18 from a list
  return typeof counter.decimals === "number" && counter.decimals > 0 ? counter.decimals : 18;
}

export function sameCounter(a?: SwapCounter | null, b?: SwapCounter | null): boolean {
  if (!a || !b) return false;
  if (a.kind === "eth" || b.kind === "eth") return a.kind === b.kind;
  if (!a.address || !b.address) return false;
  return a.address.toLowerCase() === b.address.toLowerCase();
}

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export function CounterAvatar({
  counter,
  size = 28,
}: {
  counter: SwapCounter;
  size?: number;
}) {
  return <TokenIcon counter={counter} size={size} />;
}

export default function TokenPickerDialog({
  open,
  onClose,
  onSelect,
  excludeAddress,
  title = "Select a token",
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (counter: SwapCounter) => void;
  /** The other side of the pair — hidden so a token can't be swapped for itself. */
  excludeAddress?: string | null;
  title?: string;
}) {
  const [category, setCategory] = useState<"all" | "crypto" | "stock">("all");
  const [query, setQuery] = useState("");
  const [resolving, setResolving] = useState(false);
  const [resolved, setResolved] = useState<Extract<
    SwapCounter,
    { kind: "token" }
  > | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResolved(null);
    setResolveError(null);
    const id = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const excluded = excludeAddress?.toLowerCase() ?? null;

  const listed = useMemo(() => {
    const matches = searchCommonTokens(query, category);
    return excluded
      ? matches.filter((t) => t.address.toLowerCase() !== excluded)
      : matches;
  }, [query, category, excluded]);

  const showEth = useMemo(() => {
    if (category === "stock") return false;
    const q = query.trim().toLowerCase();
    return !q || "eth".includes(q) || "ethereum".includes(q);
  }, [query, category]);

  /**
   * A pasted address that isn't on the shortlist still needs to be tradeable,
   * so it gets resolved against the contract itself.
   */
  useEffect(() => {
    const raw = query.trim();
    if (!ADDRESS_RE.test(raw)) {
      setResolved(null);
      setResolveError(null);
      return;
    }
    if (COMMON_BASE_TOKENS.some((t) => t.address.toLowerCase() === raw.toLowerCase())) {
      return;
    }

    let alive = true;
    setResolving(true);
    setResolveError(null);
    void resolveTokenByAddress(raw)
      .then(({ token }) => {
        if (!alive) return;
        if (!token) {
          setResolved(null);
          setResolveError("That address is not an ERC-20 token on Base");
          return;
        }
        setResolved(
          enrichSwapCounter({
            kind: "token",
            address: token.address,
            symbol: token.symbol,
            decimals: token.decimals ?? 18,
            imageUrl: token.imageUrl,
          }) as Extract<SwapCounter, { kind: "token" }>
        );
      })
      .catch(() => {
        if (alive) setResolveError("Could not read that contract");
      })
      .finally(() => {
        if (alive) setResolving(false);
      });
    return () => {
      alive = false;
    };
  }, [query]);

  if (!open) return null;

  const pick = (counter: SwapCounter) => {
    onSelect(enrichSwapCounter(counter));
    onClose();
  };

  const asCounter = (t: CommonToken): SwapCounter => commonTokenToCounter(t);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 bg-[var(--overlay)] backdrop-blur-sm"
      />
      <div className="relative w-full sm:max-w-md max-h-[85vh] sm:max-h-[32rem] flex flex-col rounded-t-2xl sm:rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-3)] overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-4 pb-3">
          <h2 className="text-[15px] font-semibold text-[var(--ink)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 rounded-lg text-[var(--ink-dim)] hover:text-[var(--ink)] hover:bg-[var(--bg-hover)] transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-4 pb-2">
          <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 focus-within:border-[var(--border-focus)] transition-colors">
            <Search size={15} className="text-[var(--ink-dim)] shrink-0" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or paste 0x address"
              className="flex-1 bg-transparent py-2.5 text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-dim)] outline-none"
            />
            {resolving && (
              <Loader2 size={14} className="animate-spin text-[var(--ink-dim)] shrink-0" />
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 px-4 pb-3 border-b border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setCategory("all")}
            className={`pop-pill px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              category === "all"
                ? "bg-[var(--brand-soft)] text-[var(--brand-dark)] border border-[var(--brand)]/20 shadow-xs"
                : "text-[var(--ink-dim)] hover:text-[var(--ink)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setCategory("crypto")}
            className={`pop-pill px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              category === "crypto"
                ? "bg-[var(--brand-soft)] text-[var(--brand-dark)] border border-[var(--brand)]/20 shadow-xs"
                : "text-[var(--ink-dim)] hover:text-[var(--ink)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            Crypto
          </button>
          <button
            type="button"
            onClick={() => setCategory("stock")}
            className={`pop-pill px-2.5 py-1 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer ${
              category === "stock"
                ? "bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/30 shadow-xs"
                : "text-[var(--ink-dim)] hover:text-[var(--ink)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <span>📈</span>
            Stocks (RWAs)
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3 pt-1">
          {showEth && (
            <TokenRow
              counter={ETH_COUNTER}
              name="Ether"
              onSelect={() => pick(ETH_COUNTER)}
            />
          )}

          {listed.map((t) => (
            <TokenRow
              key={t.address}
              counter={asCounter(t)}
              name={t.name}
              onSelect={() => pick(asCounter(t))}
            />
          ))}

          {resolved && (
            <>
              <p className="px-3 pt-3 pb-1 text-[11px] text-[var(--ink-dim)]">
                Found on-chain
              </p>
              <TokenRow
                counter={resolved}
                name={resolved.address}
                onSelect={() => pick(resolved)}
              />
            </>
          )}

          {!showEth && listed.length === 0 && !resolved && !resolving && (
            <p className="px-3 py-6 text-center text-[13px] text-[var(--ink-dim)]">
              {resolveError ?? "No match. Paste a contract address to trade any Base token."}
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

function TokenRow({
  counter,
  name,
  onSelect,
}: {
  counter: SwapCounter;
  name: string;
  onSelect: () => void;
}) {
  const isStock =
    counter.kind === "token" &&
    counter.address.toLowerCase().startsWith("0xb20");

  return (
    <button
      type="button"
      onClick={onSelect}
      className="pop-row w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-[var(--bg-hover)] transition-colors text-left cursor-pointer"
    >
      <CounterAvatar counter={counter} size={32} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="text-[14px] font-semibold text-[var(--ink)]">
            {counterSymbol(counter)}
          </span>
          {isVerifiedBaseToken(counter) && <VerifiedBadge size={13} />}
          {isStock && (
            <span className="px-1.5 py-0.5 rounded-md text-[11px] font-bold bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/25">
              Stock RWA
            </span>
          )}
        </span>
        <span className="block text-[12px] text-[var(--ink-dim)] truncate">{name}</span>
      </span>
    </button>
  );
}
