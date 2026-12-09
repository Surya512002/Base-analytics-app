import Link from "next/link";
import { ChevronRight, ListChecks } from "lucide-react";
import { DROPS_CONTRACT } from "@/lib/drops/client";

/** Drops sit under Gifts, Send: a gift with rules. Marked "Coming soon" while no contract is set. */
export default function DropsLink() {
  return (
    <Link href="/drops" className="pulse-surface flex min-h-[72px] items-center gap-3 p-4 text-left transition-colors hover:bg-[var(--surface-2)] sm:gap-4 sm:px-7">
      <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[image:var(--pulse-gradient)] text-[var(--tile-icon)]">
        <ListChecks size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-black text-[var(--ink)] sm:text-lg">
          Drops: gifts with rules and tasks
          {!DROPS_CONTRACT && <span className="ml-2 text-[13px] font-semibold text-[var(--ink-muted)]">Coming soon</span>}
        </span>
        <span className="block text-xs text-[var(--ink-muted)]">Daily claims, allowlists and tasks like follows or quizzes.</span>
      </span>
      <ChevronRight size={16} aria-hidden className="shrink-0 text-[var(--ink-dim)]" />
    </Link>
  );
}
