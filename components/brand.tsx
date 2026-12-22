import { cx } from "@/components/ui";

/**
 * The Emanet mark: a cloth bundle (boxçe) tied with a knot on top, the way
 * people handed something valuable to someone they trusted to keep it and
 * give it back whole. ئەمانەت is that trust; backups are the same promise.
 * Drawn in the chosen palette's colours: a cream tile with the bundle in the
 * brand colour, turned round in dark mode (the --brand-* colours in
 * globals.css). app/icon.svg is the same drawing in the default palette and
 * turns round with the system's dark mode; favicon.ico, for browsers without
 * SVG icons, is the light one.
 */
export function BrandMark({ size = 56, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="Emanet"
      className={cx("shrink-0", className)}
    >
      {/* The hairline keeps the tile's edge on a page of nearly its colour. */}
      <rect
        x="0.5"
        y="0.5"
        width="63"
        height="63"
        rx="17.5"
        fill="var(--brand-tile)"
        stroke="var(--brand-edge)"
      />
      {/* The bundle, and the folds of the cloth gathered up to the knot. */}
      <path
        d="M23 28h18c6.5 0 13 8.5 13 15.5a6.5 6.5 0 0 1-6.5 6.5h-31A6.5 6.5 0 0 1 10 43.5C10 36.5 16.5 28 23 28z"
        fill="var(--brand-cloth)"
      />
      <path
        d="M29 31c-4 5-6.5 11-7.5 19M35 31c4 5 6.5 11 7.5 19"
        fill="none"
        stroke="var(--brand-fold)"
        strokeOpacity="0.55"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* The two ends of the cloth, tied. */}
      <path d="M32 26c-3-6-8-10-13-11 1 6 6 10 13 11z" fill="var(--gold)" />
      <path d="M32 26c3-6 8-10 13-11-1 6-6 10-13 11z" fill="var(--gold)" />
      <circle cx="32" cy="27.5" r="4.5" fill="var(--gold-deep)" />
    </svg>
  );
}
