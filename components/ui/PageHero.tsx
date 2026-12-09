import type { ReactNode } from "react";
import { PILL, PILL_MAIN } from "@/components/profile/ProfileBox";

export interface HeroAction {
  label: string;
  onClick?: () => void;
  href?: string;
  primary?: boolean;
  icon?: ReactNode;
}

/**
 * The navy box at the top of a page, the same as the profile banner: title and one line on the left, buttons on
 * the right, anything extra under one hairline. Home, Markets, Swap and Earn draw the same box inline.
 */
export default function PageHero({
  eyebrow: _eyebrow,
  title,
  subtitle,
  actions = [],
  children,
  as = "h1",
}: {
  /** Kept for callers; the profile-style box has no label above the title. */
  eyebrow?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: HeroAction[];
  /** Extra content under the hairline (stats, search…). */
  children?: ReactNode;
  align?: "center" | "left";
  size?: "lg" | "md" | "sm";
  /** Use "h2" on pages that already render their own (screen-reader) h1. */
  as?: "h1" | "h2";
}) {
  const Heading = as;
  return (
    <section className="pulse-surface pulse-solid w-full min-w-0 p-4 sm:p-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Heading className="text-2xl font-black leading-tight sm:text-3xl">{title}</Heading>
          {subtitle && <p className="max-w-2xl pt-1 text-sm text-[var(--ink-soft)]">{subtitle}</p>}
        </div>
        {actions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {actions.map((a) => {
              const cls = `${a.primary ? PILL_MAIN : PILL} cursor-pointer`;
              const inner = (
                <>
                  {a.icon}
                  {a.label}
                </>
              );
              return a.href ? (
                <a key={a.label} href={a.href} className={cls}>{inner}</a>
              ) : (
                <button key={a.label} type="button" onClick={a.onClick} className={cls}>{inner}</button>
              );
            })}
          </div>
        )}
      </div>
      {children && <div className="mt-5 border-t border-[var(--border-subtle)] pt-5">{children}</div>}
    </section>
  );
}
