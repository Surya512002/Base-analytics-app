import type { ReactNode } from "react";

/**
 * One box of the owner's profile, laid out like the blue banner above it: a title and a short summary on
 * the left, its actions on the right, and the content under one hairline.
 */
export default function ProfileBox({ title, note, actions, children }: { title: string; note?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-label={title} className="pulse-surface w-full min-w-0 p-4 sm:p-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-black text-[var(--ink)]">{title}</h2>
          {note != null && <p className="text-xs tabular-nums text-[var(--ink-muted)]">{note}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children && <div className="mt-5 border-t border-[var(--border-subtle)] pt-5">{children}</div>}
    </section>
  );
}

/** Cells that fill a box edge to edge, split by hairlines. */
export const CELLS = "grid gap-px overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--border-subtle)]";
export const CELL = "flex min-w-0 flex-col gap-1 bg-[var(--surface)] p-4";
/** The box's buttons: the same pills as the banner. */
export const PILL =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--border-subtle)] px-4 text-xs font-bold text-[var(--ink)] transition-colors hover:border-[var(--brand)]";
export const PILL_MAIN = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--select)] px-4 text-xs font-bold text-[var(--on-select)] transition-colors hover:brightness-110";
