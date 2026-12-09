import { useId, type ReactNode } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";

/**
 * A box that opens in place, in the profile look: a navy icon tile, a title and one line on what it is for, a live
 * figure on the right, and the content under one hairline when opened. Lets a page show every option at a glance.
 */
export default function FoldBox({
  id,
  icon: Icon,
  title,
  note,
  aside,
  open,
  onToggle,
  children,
}: {
  id?: string;
  icon: LucideIcon;
  title: string;
  note: ReactNode;
  /** A short live figure shown on the right, e.g. "3.2% a year" or "18 stocks". */
  aside?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = useId();
  return (
    <section id={id} aria-label={title} className="pulse-surface w-full min-w-0 scroll-mt-24">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex min-h-[72px] w-full cursor-pointer items-center gap-3 p-4 text-left transition-colors hover:bg-[var(--surface-2)] sm:gap-4 sm:px-7"
      >
        <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[image:var(--pulse-gradient)] text-[var(--tile-icon)]">
          <Icon size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-black text-[var(--ink)] sm:text-lg">{title}</span>
          <span className="block text-xs text-[var(--ink-muted)]">{note}</span>
        </span>
        {aside != null && <span className="hidden shrink-0 text-right text-sm font-black tabular-nums text-[var(--ink)] sm:block">{aside}</span>}
        <ChevronDown size={18} aria-hidden className={`shrink-0 text-[var(--ink-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div id={panelId} className="border-t border-[var(--border-subtle)] p-4 sm:p-7">
          {children}
        </div>
      )}
    </section>
  );
}
