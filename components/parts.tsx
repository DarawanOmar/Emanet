import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cx } from "@/components/ui";

/** Dashboard building blocks (server-safe, no hooks). */

/**
 * The column every screen keeps to: all the space beside the rail, however
 * wide the window is (the layout pads its sides). Goes round the page's Suspense, so the loading placeholder has the page's
 * width.
 */
export function Column({ children }: { children: ReactNode }) {
  return <div className="w-full">{children}</div>;
}

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("rounded-3xl bg-surface p-5 shadow-card", className)}>
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-lg font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** A labelled number, with an optional line of context under it. */
export function Stat({
  label,
  value,
  note,
  href,
  tone,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  href?: string;
  /** Colours the note: something failed, or needs a look. */
  tone?: "neg" | "warn";
}) {
  const body = (
    <>
      <p className="text-sm font-medium text-ink-2">{label}</p>
      <p className="num mt-1 text-[2rem] leading-none font-semibold tracking-tight">{value}</p>
      {note && (
        <p
          className={cx(
            "mt-2 text-sm",
            tone === "neg" ? "text-neg" : tone === "warn" ? "text-warn" : "text-ink-3",
          )}
        >
          {note}
        </p>
      )}
    </>
  );
  const className = "block rounded-3xl bg-surface p-5 shadow-card";
  return href ? (
    <Link href={href} className={cx(className, "press hover-surface")}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

export type Tone = "neutral" | "pos" | "neg" | "warn" | "brand" | "live";

export function Pill({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
        tone === "pos" && "bg-pos-soft text-pos",
        tone === "neg" && "bg-neg-soft text-neg",
        tone === "warn" && "bg-warn-soft text-warn",
        tone === "brand" && "bg-pine text-pine-ink",
        tone === "live" && "bg-gold text-gold-ink",
        tone === "neutral" && "bg-surface-2 text-ink-2",
      )}
    >
      {tone === "live" && <span aria-hidden className="breathe size-1.5 rounded-full bg-gold-ink" />}
      {children}
    </span>
  );
}

/** Label / value pairs: two columns on wide screens, four in a panel as wide as the page. */
export function Facts({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <div className="@container">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 @7xl:grid-cols-4">
        {items.map((item) => (
          <div key={item.label} className="min-w-0">
            <dt className="text-sm text-ink-3">{item.label}</dt>
            <dd className="mt-0.5 break-words">{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** A tappable row in a list that leads to a detail page. */
export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <Link href={href} className="press hover-surface flex items-center gap-3 rounded-2xl px-3 py-3">
        <div className="min-w-0 flex-1">{children}</div>
        <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3 rtl:rotate-180" />
      </Link>
    </li>
  );
}

/**
 * Cards side by side: one column on phones, more as space grows. They share
 * the whole width, so a few cards leave no empty space beside them.
 */
export function CardGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid animate-rise grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-4 xl:gap-5">{children}</div>
  );
}

/** A grid card's name, the line under it, and its state on the far side. */
export function CardTitle({ title, sub, badge }: { title: ReactNode; sub?: ReactNode; badge?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="truncate text-lg font-semibold">{title}</h2>
        {sub && <p className="text-sm text-ink-2">{sub}</p>}
      </div>
      {badge}
    </div>
  );
}

/** Label / value rows inside a grid card. */
export function CardFacts({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="mt-4 space-y-2 text-sm">
      {items.map((item) => (
        <div key={item.label} className="flex gap-3">
          <dt className="w-24 shrink-0 text-ink-3">{item.label}</dt>
          <dd className="min-w-0 break-words">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A grid card that opens a detail page. Its last line is pinned to the
 * bottom, so cards side by side line it up.
 */
export function CardLink({ href, children, meta }: { href: string; children: ReactNode; meta: ReactNode }) {
  return (
    <Link href={href} className="press hover-surface flex flex-col rounded-3xl bg-surface p-5 shadow-card">
      {children}
      <div className="mt-auto flex items-end gap-3 pt-4">
        <p className="flex min-w-0 flex-1 flex-wrap gap-x-3 text-sm text-ink-3">{meta}</p>
        <ChevronRight aria-hidden className="size-5 shrink-0 text-ink-3 rtl:rotate-180" />
      </div>
    </Link>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-1 py-6 text-center text-sm text-ink-3">{children}</p>;
}

/** A thin bar showing one value's share of a whole. */
export function ShareBar({ value, total, label }: { value: number; total: number; label: string }) {
  const share = total > 0 ? Math.min(1, value / total) : 0;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={value}
      className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2"
    >
      <div className="bar-grow h-full rounded-full bg-chart" style={{ width: `${share * 100}%` }} />
    </div>
  );
}
