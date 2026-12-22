import type { ButtonHTMLAttributes, ReactNode } from "react";
import Link from "next/link";
import { LoaderCircle, type LucideIcon } from "lucide-react";

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "gold" | "soft" | "ghost" | "danger";
  size?: "md" | "lg" | "sm";
  loading?: boolean;
  block?: boolean;
};

// Hover only applies where a real pointer exists (Tailwind 4 wraps hover: in @media (hover: hover)).
const BUTTON_VARIANTS: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary: "bg-btn text-btn-ink hover:opacity-90",
  gold: "bg-gold text-gold-ink hover:opacity-90",
  soft: "bg-surface-2 text-ink hover:bg-line",
  ghost: "bg-transparent text-ink hover:bg-surface-2",
  danger: "bg-neg-soft text-neg hover:opacity-85",
};

const BUTTON_SIZES: Record<NonNullable<ButtonProps["size"]>, string> = {
  sm: "min-h-11 px-4 text-sm rounded-xl",
  md: "min-h-12 px-5 text-[0.95rem] rounded-2xl",
  lg: "min-h-14 px-6 text-base rounded-2xl",
};

export function buttonClass({
  variant = "primary",
  size = "md",
  block = false,
  className,
}: Pick<ButtonProps, "variant" | "size" | "block" | "className">) {
  return cx(
    "press relative inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap disabled:opacity-50",
    BUTTON_VARIANTS[variant],
    BUTTON_SIZES[size],
    block && "w-full",
    className,
  );
}

export function Button({
  variant,
  size,
  loading = false,
  block,
  className,
  children,
  disabled,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass({ variant, size, block, className })}
      {...props}
    >
      <span className={cx("inline-flex items-center gap-2", loading && "opacity-0")}>
        {children}
      </span>
      {loading && (
        <LoaderCircle aria-hidden className="absolute size-5 animate-spin" strokeWidth={2.25} />
      )}
    </button>
  );
}

/** A link that looks like a Button. */
export function ButtonLink({
  href,
  children,
  ...style
}: { href: string; children: ReactNode } & Pick<
  ButtonProps,
  "variant" | "size" | "block" | "className"
>) {
  return (
    <Link href={href} className={buttonClass(style)}>
      {children}
    </Link>
  );
}

/** On/off switch. */
export function Switch({
  checked,
  disabled,
  label,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-8 w-[3.25rem] shrink-0 items-center rounded-full p-1 transition-colors duration-200 ease-out disabled:opacity-50",
        checked ? "bg-btn" : "bg-line",
      )}
    >
      <span
        aria-hidden
        className={cx(
          "size-6 rounded-full shadow-card transition-transform duration-200 ease-out",
          checked ? "translate-x-5 bg-btn-ink rtl:-translate-x-5" : "translate-x-0 bg-surface",
        )}
      />
    </button>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cx("rounded-3xl bg-surface p-5 shadow-card", className)}>{children}</section>
  );
}

/**
 * A card's title with its icon, and a line saying what the card is for.
 * `tone` colours the icon when it doubles as a status (two-factor on).
 */
export function CardHeader({
  icon: Icon,
  title,
  hint,
  id,
  tone,
}: {
  icon: LucideIcon;
  title: string;
  hint?: ReactNode;
  id?: string;
  tone?: "pos";
}) {
  return (
    <div className="flex items-start gap-3">
      <span
        aria-hidden
        className={cx(
          "grid size-10 shrink-0 place-items-center rounded-xl",
          tone === "pos" ? "bg-pos-soft text-pos" : "bg-surface-2 text-ink-2",
        )}
      >
        <Icon className="size-5" strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1 pt-px">
        <h2 id={id} className="scroll-mt-6 text-lg leading-snug font-semibold">
          {title}
        </h2>
        {hint && <p className="mt-0.5 text-sm text-ink-2">{hint}</p>}
      </div>
    </div>
  );
}

/** Large screen title, iOS-style, with an optional action on the far side. */
export function PageHeader({
  title,
  action,
  before,
}: {
  title: string;
  action?: ReactNode;
  before?: ReactNode;
}) {
  return (
    <header className="flex min-h-12 items-center justify-between gap-3 pt-2 pb-4">
      <div className="flex min-w-0 items-center gap-2">
        {before}
        {/* Wraps instead of cutting off: long names and translations stay whole on a phone. */}
        <h1 className="min-w-0 text-[1.75rem] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere]">
          {title}
        </h1>
      </div>
      {action}
    </header>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-1 pb-2">
      <h2 className="text-sm font-semibold text-ink-2">{children}</h2>
      {action}
    </div>
  );
}

/**
 * What a screen shows before it has anything to list: what goes here, and
 * the one step that fills it.
 */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Card className="animate-rise px-6 py-10 text-center">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-surface-2 text-ink-2">
        <Icon aria-hidden className="size-7" strokeWidth={1.75} />
      </span>
      <h2 className="mt-4 text-lg font-semibold">{title}</h2>
      <p className="mx-auto mt-1.5 max-w-md text-ink-2">{children}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </Card>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("skeleton", className)} />;
}

/** Placeholder for a whole screen while its data streams in. */
export function ScreenSkeleton() {
  return (
    <div role="status" aria-busy className="space-y-4 pt-2">
      <Skeleton className="h-9 w-40" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Skeleton className="h-28 !rounded-3xl" />
        <Skeleton className="h-28 !rounded-3xl" />
        <Skeleton className="h-28 !rounded-3xl" />
        <Skeleton className="h-28 !rounded-3xl" />
      </div>
      <Skeleton className="h-48 w-full !rounded-3xl" />
    </div>
  );
}
