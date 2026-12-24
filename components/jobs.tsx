import type { ReactNode } from "react";
import { Ban, Check, Clock, LoaderCircle, X, type LucideIcon } from "lucide-react";
import type { JobKind, JobStage, JobStatus } from "@/lib/generated/prisma/enums";
import { formatBytes, formatClock, formatDateTime, formatDuration, formatRelative, isFuture } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import type { Dict } from "@/lib/i18n/dictionaries/en";
import type { Batch, JobDetail, JobRow } from "@/lib/server/jobs";
import { Pill, RowLink } from "@/components/parts";
import { JobStatusPill } from "@/components/status";
import { cx } from "@/components/ui";

/** Runs: list rows, progress, stage timeline, log. Server-safe (no hooks). */

const BACKUP_STAGES: JobStage[] = ["PREPARE", "CREATE", "PROTECT", "TRANSFER", "VERIFY"];
const RESTORE_STAGES = ["PREPARE", "TRANSFER", "VERIFY", "RESTORE"] as const satisfies readonly JobStage[];

const COPY_STAGES = ["PREPARE", "TRANSFER", "VERIFY"] as const satisfies readonly JobStage[];

/** A stage's name: a restore's TRANSFER is a download, a backup's an upload. */
export function stageName(t: Dict, kind: JobKind, stage: JobStage) {
  if (kind === "RESTORE" && stage in t.jobs.restoreStageNames) {
    return t.jobs.restoreStageNames[stage as (typeof RESTORE_STAGES)[number]];
  }
  if (kind === "COPY" && stage in t.jobs.copyStageNames) return t.jobs.copyStageNames[stage as (typeof COPY_STAGES)[number]];
  return t.jobs.stages[stage];
}

const STATUS_ICON: Record<JobStatus, { icon: LucideIcon; className: string }> = {
  QUEUED: { icon: Clock, className: "bg-surface-2 text-ink-2" },
  RUNNING: { icon: LoaderCircle, className: "bg-gold text-gold-ink" },
  SUCCEEDED: { icon: Check, className: "bg-pos-soft text-pos" },
  FAILED: { icon: X, className: "bg-neg-soft text-neg" },
  CANCELED: { icon: Ban, className: "bg-warn-soft text-warn" },
};

export function JobStatusIcon({ status, className }: { status: JobStatus; className?: string }) {
  const { icon: Icon, className: tone } = STATUS_ICON[status];
  return (
    <span aria-hidden className={cx("grid size-10 shrink-0 place-items-center rounded-xl", tone, className)}>
      <Icon className={cx("size-5", status === "RUNNING" && "animate-spin [animation-duration:2.4s]")} strokeWidth={2.25} />
    </span>
  );
}

/** How long a run took (or has been going). */
export function runDuration(job: Pick<JobRow, "claimedAt" | "finishedAt">, now = Date.now()) {
  if (!job.claimedAt) return null;
  return (job.finishedAt?.getTime() ?? now) - job.claimedAt.getTime();
}

/** A running job's stage and a bar: a share when the size is known, a moving band while it isn't yet. */
export function JobProgress({
  t,
  job,
}: {
  t: Dict;
  job: Pick<JobRow, "kind" | "status" | "stage" | "bytesDone" | "bytesTotal" | "runAfter" | "batch">;
}) {
  if (job.status === "QUEUED") {
    const later = isFuture(job.runAfter);
    return (
      <p className="text-sm text-ink-2">
        {later ? fmt(t.jobs.retryAt, { time: formatRelative(t, job.runAfter) }) : t.jobs.waiting}
      </p>
    );
  }
  if (job.status !== "RUNNING") return null;
  const share = job.batch ? job.batch.done / Math.max(1, job.batch.total) : job.bytesTotal ? Math.min(1, job.bytesDone / job.bytesTotal) : null;
  const label = job.batch ? t.jobs.databases : job.kind === "LIST" ? t.jobs.listing : job.stage ? stageName(t, job.kind, job.stage) : t.jobs.status.RUNNING;
  const amount = job.batch
    ? fmt(t.jobs.databasesDone, { done: job.batch.done, total: job.batch.total })
    : share !== null
      ? fmt(t.jobs.progress, { done: formatBytes(job.bytesDone), total: formatBytes(job.bytesTotal ?? 0) })
      : job.bytesDone > 0
        ? fmt(t.jobs.soFar, { size: formatBytes(job.bytesDone) })
        : null;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-semibold">{label}</span>
        <span className="num text-ink-2">
          {amount}
          {share !== null && <span className="ms-2 font-semibold text-ink">{Math.floor(share * 100)}%</span>}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share !== null ? Math.floor(share * 100) : undefined}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2"
      >
        {share !== null ? (
          <div className="bar-fill h-full rounded-full bg-chart" style={{ transform: `scaleX(${share})` }} />
        ) : (
          <div className="bar-indeterminate h-full rounded-full bg-chart" />
        )}
      </div>
    </div>
  );
}

/** One run in a list, leading to its page. `title` says what the row is named by. */
export function JobItem({
  t,
  locale,
  job,
  timezone,
  title = "policy",
}: {
  t: Dict;
  locale: string;
  job: JobRow;
  timezone: string;
  title?: "policy" | "time";
}) {
  const duration = job.finishedAt ? runDuration(job) : null;
  const when = job.claimedAt ?? job.createdAt;
  return (
    <RowLink href={`/${locale}/history/${job.id}`}>
      <div className="flex items-start gap-3">
        <JobStatusIcon status={job.status} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 truncate font-semibold">
              {title === "policy" ? job.policy.name : formatDateTime(t, when, timezone)}
            </span>
            {job.database !== null && <bdi className="code text-sm text-ink-2">{job.database}</bdi>}
            <JobStatusPill t={t} status={job.status} stopping={job.cancelRequested} />
            {job.kind === "COPY" && <Pill tone="brand">{t.jobs.kindCopy}</Pill>}
            {job.batch && <Pill>{fmt(t.jobs.databasesCount, { n: job.batch.total })}</Pill>}
            {job.kind === "RESTORE" && (
              <Pill tone="brand">
                {t.jobs.kindRestore}
                {job.restoreMode && ` · ${t.jobs.restoreModes[job.restoreMode]}`}
              </Pill>
            )}
          </p>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-ink-3">
            {title === "policy" && <span>{formatDateTime(t, when, timezone)}</span>}
            {title === "time" && <span>{job.server.name}</span>}
            <span>{t.jobs.triggers[job.trigger]}</span>
            {job.artifact && job.status === "SUCCEEDED" && <span className="num">{formatBytes(job.artifact.size)}</span>}
            {job.batch && job.batch.bytes > 0 && job.status !== "RUNNING" && <span className="num">{formatBytes(job.batch.bytes)}</span>}
            {duration !== null && <span>{fmt(t.jobs.took, { time: formatDuration(t, duration) })}</span>}
          </p>
          {(job.status === "RUNNING" || job.status === "QUEUED") && (
            <div className="mt-2">
              <JobProgress t={t} job={job} />
            </div>
          )}
          {job.status === "FAILED" && job.error && <p dir="auto" className="rtl:text-right mt-1 line-clamp-2 text-sm text-neg">{job.error}</p>}
        </div>
      </div>
    </RowLink>
  );
}

/** The databases of a run that backs up all of them: each leads to its own run. */
export function BatchList({ t, locale, batch }: { t: Dict; locale: string; batch: Batch }) {
  return (
    <ul className="-mx-3 max-h-[36rem] overflow-y-auto">
      {batch.items.map((item) => (
        <RowLink key={item.id} href={`/${locale}/history/${item.id}`}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <bdi className="code min-w-0 font-semibold break-all">{item.database}</bdi>
            <JobStatusPill t={t} status={item.status} />
            {item.size !== null && <span className="num text-sm text-ink-3">{formatBytes(item.size)}</span>}
          </div>
          {item.status === "FAILED" && item.error && <p dir="auto" className="rtl:text-right mt-1 line-clamp-2 text-sm text-neg">{item.error}</p>}
        </RowLink>
      ))}
    </ul>
  );
}

export function JobList({ children }: { children: ReactNode }) {
  return <ul className="-mx-3">{children}</ul>;
}

type StepState = "done" | "current" | "failed" | "canceled" | "pending";

function stepStates(job: Pick<JobDetail, "status" | "stage">, stages: readonly JobStage[]): StepState[] {
  const at = job.stage ? stages.indexOf(job.stage) : -1;
  return stages.map((_, index) => {
    if (job.status === "SUCCEEDED") return "done";
    if (job.status === "QUEUED" || at < 0 || index > at) return "pending";
    if (index < at) return "done";
    if (job.status === "RUNNING") return "current";
    return job.status === "CANCELED" ? "canceled" : "failed";
  });
}

/**
 * Prepare → Create → Protect → Upload → Verify for a backup, Prepare →
 * Download → Verify → Restore for a restore, Prepare → Copy → Verify for a
 * copy to the second storage, with where the run is (or stopped).
 */
export function StageTimeline({
  t,
  job,
  encrypted,
}: {
  t: Dict;
  job: Pick<JobDetail, "kind" | "status" | "stage">;
  encrypted: boolean;
}) {
  const restore = job.kind === "RESTORE";
  const stages: readonly JobStage[] = restore ? RESTORE_STAGES : job.kind === "COPY" ? COPY_STAGES : BACKUP_STAGES;
  const states = stepStates(job, stages);
  const hint = (stage: JobStage) =>
    restore
      ? t.jobs.restoreStageHints[stage as (typeof RESTORE_STAGES)[number]]
      : job.kind === "COPY"
        ? t.jobs.copyStageHints[stage as (typeof COPY_STAGES)[number]]
        : stage === "CREATE" && !encrypted
        ? t.jobs.createPlainHint
        : t.jobs.stageHints[stage];
  return (
    <ol className="space-y-0">
      {stages.map((stage, index) => {
        const state = states[index];
        const last = index === stages.length - 1;
        return (
          <li key={stage} className="relative flex gap-3 pb-4 last:pb-0" aria-current={state === "current" ? "step" : undefined}>
            {!last && (
              <span
                aria-hidden
                className={cx(
                  "absolute start-[0.9375rem] top-8 bottom-0 w-0.5 rounded-full",
                  state === "done" ? "bg-pos" : "bg-line",
                )}
              />
            )}
            <span
              aria-hidden
              className={cx(
                "num relative grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold",
                state === "done" && "bg-pos-soft text-pos",
                state === "current" && "bg-gold text-gold-ink",
                state === "failed" && "bg-neg-soft text-neg",
                state === "canceled" && "bg-warn-soft text-warn",
                state === "pending" && "bg-surface-2 text-ink-3",
              )}
            >
              {state === "done" ? (
                <Check className="size-4" strokeWidth={2.5} />
              ) : state === "failed" ? (
                <X className="size-4" strokeWidth={2.5} />
              ) : state === "canceled" ? (
                <Ban className="size-4" strokeWidth={2.25} />
              ) : state === "current" ? (
                <span className="breathe size-2 rounded-full bg-gold-ink" />
              ) : (
                index + 1
              )}
            </span>
            <div className="min-w-0 pt-1">
              <p className={cx("leading-tight font-semibold", state === "pending" && "text-ink-3")}>{stageName(t, job.kind, stage)}</p>
              <p className="mt-0.5 text-sm text-ink-3">{hint(stage)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The run's log, oldest first. The list is laid out bottom-up
 * (column-reverse), so it opens at the newest line and stays there as lines
 * arrive, without any script.
 */
export function JobLog({ t, events, timezone }: { t: Dict; events: JobDetail["events"]; timezone: string }) {
  if (events.length === 0) return <p className="px-1 py-4 text-sm text-ink-3">{t.jobs.logEmpty}</p>;
  return (
    <div className="flex max-h-[28rem] flex-col-reverse overflow-y-auto rounded-2xl bg-surface-2 px-3 py-2.5">
      <ol className="code text-[0.8125rem] leading-relaxed">
        {events.map((event) => (
          <li
            key={event.id}
            className={cx(
              "flex gap-3 py-0.5",
              event.level === "ERROR" && "text-neg",
              event.level === "WARN" && "text-warn",
            )}
          >
            <span className="shrink-0 text-ink-3 tabular-nums">{formatClock(event.at, timezone)}</span>
            <span className="min-w-0 break-words whitespace-pre-wrap">{event.message}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
