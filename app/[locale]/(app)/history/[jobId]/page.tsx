import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveRestore } from "lucide-react";
import { AutoRefresh } from "@/components/app-events";
import { BackLink } from "@/components/back-link";
import { CodeBlock } from "@/components/form";
import { CancelJobButton, RunNowButton } from "@/components/job-actions";
import { BatchList, JobLog, JobProgress, StageTimeline, runDuration } from "@/components/jobs";
import { Column, Facts, Panel, Pill } from "@/components/parts";
import { ArtifactStatusPill, JobStatusPill } from "@/components/status";
import { ButtonLink, PageHeader, ScreenSkeleton, cx } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatBytes, formatDateTime, formatDuration } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import { getJob } from "@/lib/server/jobs";
import { getTimezone } from "@/lib/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.jobs.title };
}

export default function JobPage({ params }: PageProps<"/[locale]/history/[jobId]">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <JobDetailScreen params={params} />
      </Suspense>
    </Column>
  );
}

async function JobDetailScreen({ params }: Pick<PageProps<"/[locale]/history/[jobId]">, "params">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const { jobId } = await params;
  const [job, timezone] = await Promise.all([getJob(jobId), getTimezone()]);
  if (!job) notFound();

  const active = job.status === "QUEUED" || job.status === "RUNNING";
  const restore = job.kind === "RESTORE";
  const source = job.sourceArtifact;
  const copy = job.kind === "COPY";
  const canRestore = !restore && job.artifact?.status === "VERIFIED";
  const duration = runDuration(job);
  const linkClass = "font-semibold underline decoration-gold decoration-2 underline-offset-4";
  const at = (date: Date | null) => (date ? formatDateTime(t, date, timezone) : <span className="text-ink-3">—</span>);

  return (
    <>
      {active && <AutoRefresh seconds={3} />}
      <PageHeader title={job.policy.name} before={<BackLink href={`/${locale}/history`} label={t.common.back} />} />
      <div className="mb-5 -mt-2 flex flex-wrap items-center gap-2">
        <JobStatusPill t={t} status={job.status} stopping={job.cancelRequested} />
        {restore ? (
          <Pill tone="brand">
            {t.jobs.kindRestore}
            {job.restoreMode && ` · ${t.jobs.restoreModes[job.restoreMode]}`}
          </Pill>
        ) : copy ? (
          <Pill tone="brand">{t.jobs.kindCopy}</Pill>
        ) : (
          <Pill>{t.jobs.triggers[job.trigger]}</Pill>
        )}
        {job.database !== null && (
          <Pill>
            <bdi className="code">{job.database}</bdi>
          </Pill>
        )}
        {job.batch && <Pill>{fmt(t.jobs.databasesCount, { n: job.batch.total })}</Pill>}
        {job.maxAttempts > 1 && <Pill>{fmt(t.jobs.attempt, { n: job.attempt, max: job.maxAttempts })}</Pill>}
      </div>

      <div className="animate-rise space-y-5">
        {(active || restore || canRestore || (!copy && job.status !== "SUCCEEDED")) && (
          <div className="flex flex-wrap gap-2">
            {active ? (
              <CancelJobButton jobId={job.id} name={job.policy.name} stopping={job.cancelRequested} />
            ) : restore ? (
              source?.status === "VERIFIED" && (
                <ButtonLink href={`/${locale}/restore/${source.id}`} variant="soft" size="sm">
                  <ArchiveRestore aria-hidden className="size-4" />
                  {t.jobs.restoreAgain}
                </ButtonLink>
              )
            ) : (
              <>
                {!copy && job.status !== "SUCCEEDED" && <RunNowButton policyId={job.policy.id} variant="soft" />}
                {canRestore && job.artifact && (
                  <ButtonLink href={`/${locale}/restore/${job.artifact.id}`} variant="soft" size="sm">
                    <ArchiveRestore aria-hidden className="size-4" />
                    {t.jobs.restoreThis}
                  </ButtonLink>
                )}
              </>
            )}
          </div>
        )}

        {active && (
          <Panel>
            <JobProgress t={t} job={job} />
          </Panel>
        )}

        {(job.status === "FAILED" || (restore && job.status === "CANCELED")) && job.error && (
          <Panel title={t.jobs.error} className="!bg-neg-soft">
            <p dir="auto" className="rtl:text-right break-words text-neg">{job.error}</p>
          </Panel>
        )}

        {job.result && job.result.details.length > 0 && (
          <Panel title={t.jobs.restoreResult} className="!bg-pos-soft">
            <ul className="space-y-1">
              {job.result.details.map((line) => (
                <li key={line} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {job.safetyCopy && (
          <Panel title={t.jobs.safetyCopy} className="!bg-warn-soft">
            <p className="mb-3 text-sm text-ink-2">{t.jobs.safetyCopyHint}</p>
            <CodeBlock value={job.safetyCopy} label={t.jobs.safetyCopy} />
          </Panel>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {job.kind === "LIST" ? (
            <Panel title={t.jobs.databases} action={job.batch ? <span className="num text-sm text-ink-3">{formatBytes(job.batch.bytes)}</span> : undefined}>
              {job.batch ? <BatchList t={t} locale={locale} batch={job.batch} /> : <p className="text-sm text-ink-3">{t.jobs.listing}</p>}
            </Panel>
          ) : (
            <Panel title={t.jobs.stagesTitle}>
              <StageTimeline t={t} job={job} encrypted={job.artifact?.encrypted ?? job.policy.encrypt} />
            </Panel>
          )}

          <Panel title={t.backups.details}>
            <Facts
              items={[
                {
                  label: t.jobs.policy,
                  value: (
                    <Link href={`/${locale}/backups/${job.policy.id}`} className={linkClass}>
                      {job.policy.name}
                    </Link>
                  ),
                },
                {
                  label: t.jobs.server,
                  value: (
                    <Link href={`/${locale}/servers/${job.server.id}`} className={linkClass}>
                      {job.server.name}
                    </Link>
                  ),
                },
                ...(job.database !== null ? [{ label: t.backups.dbName, value: <bdi className="code">{job.database}</bdi> }] : []),
                ...(job.parentId
                  ? [
                      {
                        label: t.jobs.partOf,
                        value: (
                          <Link href={`/${locale}/history/${job.parentId}`} className={linkClass}>
                            {t.jobs.wholeRun}
                          </Link>
                        ),
                      },
                    ]
                  : []),
                ...(restore
                  ? [
                      {
                        label: t.jobs.restoreFrom,
                        value: source ? (
                          source.status === "VERIFIED" ? (
                            <Link href={`/${locale}/restore/${source.id}`} className={linkClass}>
                              {formatDateTime(t, source.createdAt, timezone)}
                            </Link>
                          ) : (
                            <span>
                              {formatDateTime(t, source.createdAt, timezone)} · <ArtifactStatusPill t={t} status={source.status} />
                            </span>
                          )
                        ) : (
                          at(null)
                        ),
                      },
                      {
                        label: t.jobs.restoreTarget,
                        value:
                          job.restoreMode === "TEST" ? (
                            t.jobs.restoreTargetTest
                          ) : (
                            <bdi className="code">{job.restoreTarget}</bdi>
                          ),
                      },
                      ...(job.policy.sourceType !== "DIRECTORY"
                        ? [
                            {
                              label: t.jobs.restoreAccount,
                              value: job.restoreDbUser ? (
                                <bdi className="code">{job.restoreDbUser}</bdi>
                              ) : (
                                <span className="text-ink-2">{t.jobs.restoreAccountPolicy}</span>
                              ),
                            },
                          ]
                        : []),
                    ]
                  : []),
                ...(copy
                  ? [
                      {
                        label: t.jobs.restoreFrom,
                        value: source ? (
                          <Link href={`/${locale}/restore/${source.id}`} className={linkClass}>
                            {formatDateTime(t, source.createdAt, timezone)}
                          </Link>
                        ) : (
                          at(null)
                        ),
                      },
                      { label: t.jobs.copyTo, value: job.copyTo ?? at(null) },
                    ]
                  : []),
                ...(job.scheduledFor ? [{ label: t.jobs.scheduledFor, value: at(job.scheduledFor) }] : []),
                { label: t.jobs.queued, value: at(job.createdAt) },
                { label: t.jobs.started, value: at(job.claimedAt) },
                {
                  label: t.jobs.finished,
                  value: job.finishedAt ? (
                    <span>
                      {at(job.finishedAt)}
                      {duration !== null && (
                        <span className="block text-sm text-ink-3">{fmt(t.jobs.took, { time: formatDuration(t, duration) })}</span>
                      )}
                    </span>
                  ) : (
                    at(null)
                  ),
                },
              ]}
            />
          </Panel>
        </div>

        {job.artifacts.length > 0 && (
          <div className={cx("grid grid-cols-1 gap-5", job.artifacts.length > 1 && "lg:grid-cols-2")}>
            {job.artifacts.map((artifact) => (
              <Panel key={artifact.id} title={t.jobs.file} action={<ArtifactStatusPill t={t} status={artifact.status} />}>
                <Facts
                  items={[
                    { label: t.jobs.size, value: <span className="num">{formatBytes(artifact.size)}</span> },
                    {
                      label: t.jobs.encryption,
                      value: artifact.encrypted ? t.backups.encrypted : t.backups.notEncrypted,
                    },
                    {
                      label: t.jobs.location,
                      value: (
                        <span>
                          {artifact.storage.name} ·{" "}
                          <bdi className="code">{`${artifact.storage.bucket}/${artifact.objectKey}`}</bdi>
                        </span>
                      ),
                    },
                    { label: t.jobs.sha256, value: <bdi className="code">{artifact.sha256}</bdi> },
                    { label: t.jobs.parts, value: <span className="num">{artifact.partCount}</span> },
                    ...(artifact.versionId
                      ? [{ label: artifact.storage.provider === "GDRIVE" ? t.jobs.driveFile : t.jobs.version, value: <bdi className="code">{artifact.versionId}</bdi> }]
                      : []),
                    ...(artifact.checkedAt && (artifact.status === "VERIFIED" || artifact.status === "MISSING")
                      ? [{ label: t.jobs.checkedInStorage, value: at(artifact.checkedAt) }]
                      : []),
                  ]}
                />
              </Panel>
            ))}
          </div>
        )}

        <Panel title={t.jobs.log}>
          <JobLog t={t} events={job.events} timezone={timezone} />
        </Panel>
      </div>
    </>
  );
}
