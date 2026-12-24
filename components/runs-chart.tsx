"use client";

import { useId, useState } from "react";
import { Check, X } from "lucide-react";
import { formatDayKey } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import type { DayRuns } from "@/lib/server/overview";
import { cx } from "@/components/ui";

/** Makes the card about as tall as the five next runs beside it. */
const HEIGHT = 196;
const MAX_BAR = 18;
/** The surface-coloured gap between the two parts of a column. */
const GAP = 2;

/** Clean tick values for a small count axis: 0, step, 2·step… */
function ticksFor(max: number) {
  const top = Math.max(1, max);
  const step = top <= 4 ? 1 : top <= 10 ? 2 : top <= 25 ? 5 : top <= 50 ? 10 : Math.ceil(top / 50) * 10;
  const ceiling = Math.ceil(top / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= ceiling; value += step) ticks.push(value);
  return { ticks, ceiling };
}

/**
 * Backups per day, stacked: verified at the base, failed on top. The two
 * series mean pass/fail, so they wear the status chart tokens (validated for
 * colour-blind separation in both modes) and the legend carries an icon, a
 * label and the period's total, so colour is never the only cue. Hover or
 * focus a day for its numbers; a table carries them for screen readers.
 */
export function RunsChart({ data }: { data: DayRuns[] }) {
  const { t, locale } = useI18n();
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const { ticks, ceiling } = ticksFor(Math.max(...data.map((d) => d.ok + d.failed)));
  const totals = data.reduce((sum, d) => ({ ok: sum.ok + d.ok, failed: sum.failed + d.failed }), { ok: 0, failed: 0 });
  const tip = active !== null ? data[active] : null;
  const dayText = (d: DayRuns) => fmt(t.overview.chartDay, { day: formatDayKey(t, d.day), ok: d.ok, failed: d.failed });
  const y = (value: number) => HEIGHT - (value / ceiling) * HEIGHT;

  return (
    <figure>
      <figcaption className="sr-only">{t.overview.chartTitle}</figcaption>
      <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2">
        <li className="flex items-center gap-2">
          <span aria-hidden className="grid size-4 place-items-center rounded-[4px] bg-chart-ok text-surface">
            <Check className="size-3" strokeWidth={3} />
          </span>
          {t.overview.chartOk}
          <span className="num font-semibold text-ink">{totals.ok}</span>
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden className="grid size-4 place-items-center rounded-[4px] bg-chart-fail text-surface">
            <X className="size-3" strokeWidth={3} />
          </span>
          {t.overview.chartFailed}
          <span className="num font-semibold text-ink">{totals.failed}</span>
        </li>
      </ul>

      <div className="flex gap-2" dir="ltr">
        {/* y axis */}
        <div aria-hidden className="num relative w-6 shrink-0 text-end text-[0.6875rem] text-ink-3" style={{ height: HEIGHT }}>
          {ticks.map((tick) => (
            <span key={tick} className="absolute end-0 -translate-y-1/2 leading-none" style={{ top: y(tick) }}>
              {tick}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          {/* gridlines */}
          <div aria-hidden className="absolute inset-x-0 top-0" style={{ height: HEIGHT }}>
            {ticks.map((tick) => (
              <div key={tick} className="absolute inset-x-0 border-t border-line" style={{ top: y(tick) }} />
            ))}
          </div>
          {/* columns: oldest on the left, like a timeline, in every language */}
          <div className="relative flex items-end" style={{ height: HEIGHT }} onPointerLeave={() => setActive(null)}>
            {data.map((d, index) => {
              const total = d.ok + d.failed;
              const height = total === 0 ? 0 : Math.max(4, (total / ceiling) * HEIGHT);
              const both = d.ok > 0 && d.failed > 0;
              // Split what's left after the gap by count, each part at least 2 px.
              const room = height - (both ? GAP : 0);
              const failedPx = d.failed === 0 ? 0 : both ? Math.max(2, Math.round((d.failed / total) * room)) : room;
              const okPx = d.ok === 0 ? 0 : room - failedPx;
              return (
                <button
                  key={d.day}
                  type="button"
                  aria-label={dayText(d)}
                  aria-describedby={active === index ? `${id}-tip` : undefined}
                  onPointerEnter={() => setActive(index)}
                  onFocus={() => setActive(index)}
                  onBlur={() => setActive(null)}
                  className="group flex h-full flex-1 items-end justify-center outline-none"
                >
                  <span
                    className="flex w-full flex-col justify-end transition-opacity duration-150 group-focus-visible:rounded-t-[4px] group-focus-visible:ring-2 group-focus-visible:ring-focus"
                    style={{ maxWidth: MAX_BAR, height, gap: both ? GAP : 0, opacity: active === null || active === index ? 1 : 0.45 }}
                  >
                    {failedPx > 0 && <span className="w-full shrink-0 rounded-t-[4px] bg-chart-fail" style={{ height: failedPx }} />}
                    {okPx > 0 && (
                      <span className={cx("w-full shrink-0 bg-chart-ok", d.failed === 0 && "rounded-t-[4px]")} style={{ height: okPx }} />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          {tip && active !== null && (
            <div
              id={`${id}-tip`}
              role="status"
              dir={locale === "en" ? "ltr" : "rtl"}
              className="pointer-events-none absolute -top-2 z-10 rounded-xl bg-btn px-3 py-1.5 text-sm whitespace-nowrap text-btn-ink shadow-float"
              style={{
                left: `${((active + 0.5) / data.length) * 100}%`,
                // Centred over the day, but kept inside the chart at both ends.
                transform: `translate(${active < 4 ? "-15%" : active > data.length - 5 ? "-85%" : "-50%"}, -100%)`,
              }}
            >
              {dayText(tip)}
            </div>
          )}
          {/* first and last day under the axis */}
          <div aria-hidden className="mt-2 flex justify-between text-[0.6875rem] text-ink-3">
            <span>{formatDayKey(t, data[0].day)}</span>
            <span>{formatDayKey(t, data[data.length - 1].day)}</span>
          </div>
        </div>
      </div>

      <table className="sr-only">
        <caption>{t.overview.chartTitle}</caption>
        <thead>
          <tr>
            <th scope="col">—</th>
            <th scope="col">{t.overview.chartOk}</th>
            <th scope="col">{t.overview.chartFailed}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}>
              <th scope="row">{formatDayKey(t, d.day)}</th>
              <td>{d.ok}</td>
              <td>{d.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
