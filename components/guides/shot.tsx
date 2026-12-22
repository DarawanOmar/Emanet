import type { ReactNode } from "react";
import { ChevronDown, Lock, X } from "lucide-react";
import { cx } from "@/components/ui";

/**
 * A screenshot of a provider's website, drawn in HTML: a browser frame with
 * the page's real address, and the page in the provider's own look. Numbered
 * <Mark>s point at what each step's numbered points say to click or copy.
 * Server-safe (no hooks).
 */

export type Brand = "b2" | "aws" | "cf" | "tg" | "gd";

export function Shot({
  url,
  brand,
  label,
  site = false,
  children,
}: {
  /** The address shown in the bar, without https://. */
  url: string;
  brand: Brand;
  /** What the picture shows, for screen readers. */
  label: string;
  /** A marketing / sign-up page rather than the signed-in console. */
  site?: boolean;
  children: ReactNode;
}) {
  return (
    <figure role="img" aria-label={label} className="shot">
      <div aria-hidden className="shot-chrome">
        <span className="shot-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="shot-url">
          <Lock strokeWidth={2.25} />
          <span>{url}</span>
        </span>
      </div>
      <div aria-hidden dir="ltr" lang="en" className="shot-page" data-brand={brand} data-site={site || undefined}>
        {children}
      </div>
    </figure>
  );
}

/** Rings what to click or copy, with the number of the point that mentions it. */
export function Mark({
  n,
  children,
  inline = false,
  start = false,
  className,
}: {
  n: number;
  children: ReactNode;
  inline?: boolean;
  /** Put the number on the left corner (for marks by the right edge). */
  start?: boolean;
  className?: string;
}) {
  return (
    <span className={cx("shot-mark", inline ? "shot-mark-inline" : "shot-mark-block", className)}>
      {children}
      <span className={cx("shot-badge", start && "shot-badge-start")}>{n}</span>
    </span>
  );
}

/* ---- the console's frame ---- */

export function Head({
  logo,
  children,
  search,
  user = null,
}: {
  logo: ReactNode;
  children?: ReactNode;
  search?: string;
  user?: string | null;
}) {
  return (
    <div className="shot-head">
      <span className="shot-logo">{logo}</span>
      {search ? <span className="shot-head-search">{search}</span> : null}
      <span className="shot-head-fill" />
      {children}
      {user && <span className="shot-avatar">{user}</span>}
    </div>
  );
}

export function LogoMark() {
  return <i className="shot-logo-mark" />;
}

export function HeadItem({ children, hideNarrow }: { children: ReactNode; hideNarrow?: boolean }) {
  return <span className={cx("shot-head-item", hideNarrow && "shot-hide-narrow")}>{children}</span>;
}

export type SideEntry = string | { label: ReactNode; active?: boolean; title?: boolean };

/** The console's left navigation (hidden in narrow screenshots, as consoles do). */
export function Side({ items }: { items: SideEntry[] }) {
  return (
    <nav className="shot-side">
      {items.map((item, i) => {
        const entry = typeof item === "string" ? { label: item } : item;
        if (entry.title) {
          return (
            <span key={i} className="shot-side-title">
              {entry.label}
            </span>
          );
        }
        return (
          <span key={i} className={cx("shot-side-item", entry.active && "shot-side-active")}>
            {entry.label}
          </span>
        );
      })}
    </nav>
  );
}

/** Header + sidebar + page: the signed-in console (some consoles have no header). */
export function Console({ head, side, children }: { head?: ReactNode; side?: ReactNode; children: ReactNode }) {
  return (
    <>
      {head}
      <div className="shot-body">
        {side}
        <div className="shot-main">{children}</div>
      </div>
    </>
  );
}

/* ---- text ---- */

export function Crumbs({ items }: { items: string[] }) {
  return (
    <p className="shot-crumbs">
      {items.map((item, i) => (
        <span key={i}>
          {i > 0 && <span> › </span>}
          {i === items.length - 1 ? <span>{item}</span> : item}
        </span>
      ))}
    </p>
  );
}

export function H1({ children }: { children: ReactNode }) {
  return <p className="shot-h1">{children}</p>;
}

export function H2({ children }: { children: ReactNode }) {
  return <p className="shot-h2">{children}</p>;
}

export function Text({
  children,
  tone,
  mono,
}: {
  children: ReactNode;
  tone?: "muted" | "small" | "link";
  mono?: boolean;
}) {
  return (
    <p
      className={cx(
        tone === "muted" && "shot-muted",
        tone === "small" && "shot-small",
        tone === "link" && "shot-link",
        mono && "shot-mono",
      )}
    >
      {children}
    </p>
  );
}

export function Mono({ children }: { children: ReactNode }) {
  return <span className="shot-mono">{children}</span>;
}

export function A({ children }: { children: ReactNode }) {
  return <span className="shot-link">{children}</span>;
}

/** Grey bars where the page has text that doesn't matter for the step. */
export function Faint({ widths = ["80%", "55%"] }: { widths?: string[] }) {
  return (
    <span className="flex flex-col gap-1.5">
      {widths.map((width, i) => (
        <i key={i} className="shot-faint" style={{ width }} />
      ))}
    </span>
  );
}

/* ---- layout ---- */

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("shot-card", className)}>{children}</div>;
}

export function Split({ children }: { children: ReactNode }) {
  return <div className="shot-row-split">{children}</div>;
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="shot-row">{children}</div>;
}

export function KV({ items }: { items: Array<[ReactNode, ReactNode]> }) {
  return (
    <dl className="shot-kv">
      {items.map(([key, value], i) => (
        <div key={i} className="contents">
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Table({ head, rows }: { head: ReactNode[]; rows: ReactNode[][] }) {
  return (
    <table className="shot-table">
      <thead>
        <tr>
          {head.map((cell, i) => (
            <th key={i}>{cell}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            {row.map((cell, j) => (
              <td key={j}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Notice({ children, tone = "ok" }: { children: ReactNode; tone?: "ok" | "warn" | "info" }) {
  return (
    <div className="shot-notice" data-tone={tone === "ok" ? undefined : tone}>
      {children}
    </div>
  );
}

/* ---- controls ---- */

export function Btn({
  children,
  kind = "primary",
}: {
  children: ReactNode;
  kind?: "primary" | "secondary" | "link";
}) {
  return (
    <span className={cx("shot-btn", kind === "secondary" && "shot-btn-secondary", kind === "link" && "shot-btn-link")}>
      {children}
    </span>
  );
}

export function Input({
  label,
  value,
  placeholder,
  hint,
  select = false,
  password = false,
}: {
  label?: ReactNode;
  value?: ReactNode;
  placeholder?: string;
  hint?: ReactNode;
  select?: boolean;
  password?: boolean;
}) {
  return (
    <div className="shot-field">
      {label && <span className="shot-label">{label}</span>}
      <span className="shot-input">
        {value ? (
          <span className={password ? "tracking-[0.2em]" : undefined}>{password ? "••••••••••••" : value}</span>
        ) : (
          <span className="shot-placeholder">{placeholder}</span>
        )}
        {select && <ChevronDown aria-hidden className={cx("shot-chev", "size-3.5")} />}
      </span>
      {hint && <span className="shot-hint">{hint}</span>}
    </div>
  );
}

export function Label({ children }: { children: ReactNode }) {
  return <span className="shot-label">{children}</span>;
}

export function Choice({
  label,
  on = false,
  box = false,
  hint,
}: {
  label: ReactNode;
  on?: boolean;
  /** A checkbox rather than a radio button. */
  box?: boolean;
  hint?: ReactNode;
}) {
  return (
    <span className="shot-choice">
      <i className={cx(box ? "shot-check" : "shot-radio", on && "shot-on")} />
      <span>
        {label}
        {hint && <span className={cx("shot-hint", "block")}>{hint}</span>}
      </span>
    </span>
  );
}

/* ---- dialogs and sign-up pages ---- */

/** A dialog over the dimmed page behind it. */
export function Modal({
  title,
  children,
  foot,
  behind,
}: {
  title: ReactNode;
  children: ReactNode;
  foot?: ReactNode;
  /** The page under the dialog. */
  behind?: ReactNode;
}) {
  return (
    <>
      {behind && <div className="shot-modal-behind">{behind}</div>}
      <div className="shot-modal-wrap">
        <div className="shot-modal">
          <div className="shot-modal-title">
            <span>{title}</span>
            <X aria-hidden className="size-4 opacity-60" />
          </div>
          {children}
          {foot && <div className="shot-modal-foot">{foot}</div>}
        </div>
      </div>
    </>
  );
}

/** A sign-up page: the pitch on the left (wide shots), the form on the right. */
export function SignUp({ pitch, children }: { pitch: ReactNode; children: ReactNode }) {
  return (
    <div className="shot-signup">
      <div className="shot-signup-pitch">{pitch}</div>
      <div className="shot-signup-form">{children}</div>
    </div>
  );
}
