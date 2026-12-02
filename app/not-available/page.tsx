import type { Metadata } from "next";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";

export const metadata: Metadata = {
  title: "Not available in the United States | Base Analytics",
  description: "Base Analytics is not available to people in the United States.",
  robots: { index: false, follow: false },
};

/** What a visitor in the United States sees on every page of the app (see middleware.ts). */
export default function NotAvailablePage() {
  return (
    <main className="app-container flex min-h-screen max-w-xl flex-col justify-center gap-5 py-12 text-[var(--ink)]">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-500/15 text-amber-600">
        <ShieldAlert size={24} aria-hidden />
      </span>
      <h1 className="font-display text-3xl font-black tracking-tight">Not available in the United States</h1>
      <p className="text-sm leading-relaxed text-[var(--ink-muted)]">
        Base Analytics can&apos;t be used from the United States. Trading, lending, token launches, gifts and every other feature are switched off for visitors there, whatever wallet they use.
      </p>
      <p className="text-sm leading-relaxed text-[var(--ink-muted)]">
        If you are not in the United States and see this, a VPN or a network that routes through the US may be the cause. Turn it off and reload.
      </p>
      <p className="text-sm leading-relaxed text-[var(--ink-muted)]">
        If you already have funds in our contracts (an open order, a recurring plan or a gift card), they stay yours. The contracts can be used directly on BaseScan, and the{" "}
        <Link href="/docs" className="font-semibold text-[var(--brand-text)] underline">
          Documents
        </Link>{" "}
        list their addresses.
      </p>
      <nav aria-label="Legal" className="flex flex-wrap gap-4 pt-2 text-xs font-semibold text-[var(--ink-muted)]">
        <Link href="/terms" className="hover:text-[var(--brand-text)]">Terms</Link>
        <Link href="/privacy" className="hover:text-[var(--brand-text)]">Privacy</Link>
        <Link href="/risk-disclosure" className="hover:text-[var(--brand-text)]">Risk disclosure</Link>
        <Link href="/restricted-regions" className="hover:text-[var(--brand-text)]">Restricted regions</Link>
      </nav>
    </main>
  );
}
