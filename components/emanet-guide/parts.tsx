import type { ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { cx } from "@/components/ui";
import { WatchPart } from "./film";
import { FILMS } from "./film-data";

/** Building blocks of the Emanet guide (Settings → Emanet guide). Server-safe, no hooks (WatchPart is a client button). */

/** Inline code: a command, a path, a status. */
export function C({ children }: { children: ReactNode }) {
  return <code className="code rounded-md bg-surface-2 px-1.5 py-0.5 text-ink">{children}</code>;
}

/** Commands or a request, scrolling sideways when a line is long. */
export function Code({ children }: { children: ReactNode }) {
  return (
    <pre
      dir="ltr"
      className="overflow-x-auto rounded-2xl bg-pine px-4 py-3.5 font-mono text-[0.8125rem] leading-relaxed text-pine-ink"
    >
      <code>{children}</code>
    </pre>
  );
}

/** A comment inside Code. */
export function Dim({ children }: { children: ReactNode }) {
  return <span className="text-pine-ink-2">{children}</span>;
}

export function Section({
  id,
  n,
  label,
  title,
  intro,
  children,
}: {
  id: string;
  n: string;
  label: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-6 pt-14">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <p className="text-xs font-semibold tracking-[0.08em] text-ink-3 uppercase rtl:tracking-normal">
          {n} · {label}
        </p>
        {FILMS.en.chapters.some((chapter) => chapter.section === id) && <WatchPart section={id}>Watch</WatchPart>}
      </div>
      <h2 id={`${id}-title`} className="mt-1 text-2xl leading-tight font-semibold tracking-tight text-balance sm:text-[1.75rem]">
        {title}
      </h2>
      {intro && <p className="mt-2 max-w-3xl text-ink-2">{intro}</p>}
      <div className="mt-5 space-y-4">{children}</div>
    </section>
  );
}

/** A smaller heading inside a section. */
export function Sub({ children }: { children: ReactNode }) {
  return <h3 className="px-1 pt-4 text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase rtl:tracking-normal">{children}</h3>;
}

/** Cards side by side, by the width the screen has beside the rail. */
export function Grid({ children, cols = 3 }: { children: ReactNode; cols?: 2 | 3 }) {
  return (
    <div className={cx("grid grid-cols-1 gap-4 @2xl:grid-cols-2", cols === 3 && "@5xl:grid-cols-3")}>{children}</div>
  );
}

export function Tile({
  kicker,
  title,
  hi,
  children,
}: {
  kicker?: string;
  title?: ReactNode;
  /** Ringed in the accent: the part this guide is mostly about. */
  hi?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx("min-w-0 rounded-3xl bg-surface p-5 shadow-card", hi && "ring-2 ring-gold ring-inset")}>
      {kicker && <p className="text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase rtl:tracking-normal">{kicker}</p>}
      {title && <h3 className="mt-0.5 text-lg leading-snug font-semibold">{title}</h3>}
      <div className={cx("space-y-2.5 text-ink-2", (kicker || title) ? "mt-2" : null)}>{children}</div>
    </div>
  );
}

export function List({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-1.5 ps-5 marker:text-ink-3">{children}</ul>;
}

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="space-y-3">{children}</ol>;
}

export function Step({
  n,
  title,
  stage,
  children,
}: {
  n: number;
  title: string;
  /** The job stage the app shows while this step runs. */
  stage?: string;
  children: ReactNode;
}) {
  return (
    <li className="flex min-w-0 gap-4 rounded-3xl bg-surface p-5 shadow-card">
      <span
        aria-hidden
        className="num grid size-8 shrink-0 place-items-center rounded-full bg-gold text-sm font-semibold text-gold-ink"
      >
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-lg leading-snug font-semibold">
          {title}
          {stage && <Stage>{stage}</Stage>}
        </h3>
        <div className="mt-1.5 space-y-2.5 text-ink-2">{children}</div>
      </div>
    </li>
  );
}

export function Stage({ children }: { children: ReactNode }) {
  return (
    <span className="code rounded-full bg-gold px-2 py-px text-[0.6875rem] font-semibold tracking-wide text-gold-ink">
      {children}
    </span>
  );
}

/** A run's status, as History shows it. */
export function Status({ tone = "neutral", children }: { tone?: "neutral" | "pos" | "neg"; children: ReactNode }) {
  return (
    <span
      className={cx(
        "code rounded-full px-2.5 py-1 text-xs font-semibold tracking-wide",
        tone === "pos" && "bg-pos-soft text-pos",
        tone === "neg" && "bg-neg-soft text-neg",
        tone === "neutral" && "bg-surface text-ink shadow-card",
      )}
    >
      {children}
    </span>
  );
}

export function Note({ tone = "key", children }: { tone?: "key" | "plain" | "warn"; children: ReactNode }) {
  return (
    <div
      className={cx(
        "flex max-w-4xl gap-2.5 rounded-2xl px-4 py-3",
        tone === "key" && "bg-gold/20 text-ink",
        tone === "plain" && "bg-surface-2 text-ink-2",
        tone === "warn" && "bg-warn-soft text-ink",
      )}
    >
      {tone === "warn" && <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0 text-warn" />}
      <div className="min-w-0 space-y-2">{children}</div>
    </div>
  );
}

/** A big number with what it means. */
export function Beat({ value, unit, children }: { value: string; unit: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-3xl bg-surface p-5 shadow-card">
      <p className="num text-[2.25rem] leading-none font-semibold tracking-tight">
        {value}
        <span className="ms-1 text-base font-medium text-ink-3">{unit}</span>
      </p>
      <p className="mt-2.5 text-sm text-ink-2">{children}</p>
    </div>
  );
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-3xl bg-surface shadow-card">
      <table className="w-full min-w-[38rem] border-collapse text-sm">
        <thead>
          <tr>
            {head.map((label) => (
              <th
                key={label}
                scope="col"
                className="border-b border-line px-4 py-3 text-start text-xs font-semibold tracking-[0.06em] text-ink-3 uppercase rtl:tracking-normal"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-line last:border-0">
              {row.map((cell, j) => (
                <td key={j} className={cx("px-4 py-3 align-top", j === 0 ? "text-ink" : "text-ink-2")}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
