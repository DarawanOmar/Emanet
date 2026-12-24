import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check, X } from "lucide-react";
import { AutoRefresh } from "@/components/app-events";
import { CheckStorageButton, DeleteExpiredButton, DropDatabaseButton, ReleaseHoldButton } from "@/components/backup-actions";
import { BackLink } from "@/components/back-link";
import { JobItem, JobList } from "@/components/jobs";
import { Column, Empty, Facts, Panel, Pill, RowLink } from "@/components/parts";
import { PolicyActions } from "@/components/policy-actions";
import { ArtifactStatusPill } from "@/components/status";
import { PageHeader, ScreenSkeleton, cx } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatBytes, formatDateTime, formatRelative, formatRun } from "@/lib/format";
import { fmt, isolate } from "@/lib/i18n/config";
import type { Dict } from "@/lib/i18n/dictionaries/en";
import { getI18n } from "@/lib/i18n/server";
import { retentionText, scheduleText } from "@/lib/policy-text";
import { nextRuns } from "@/lib/schedule";
import { db } from "@/lib/server/db";
import { listJobs } from "@/lib/server/jobs";
import { getPolicy } from "@/lib/server/policies";
import { policyDatabases, storedBackups, type PolicyDatabaseRow, type StoredBackups } from "@/lib/server/retention";
import { getTimezone } from "@/lib/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.backups.title };
}

export default function PolicyPage({ params, searchParams }: PageProps<"/[locale]/backups/[policyId]">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <PolicyDetail params={params} searchParams={searchParams} />
      </Suspense>
    </Column>
  );
}

async function PolicyDetail({ params, searchParams }: PageProps<"/[locale]/backups/[policyId]">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const { policyId } = await params;
  const policy = await getPolicy(policyId);
  if (!policy) notFound();
  const databases = await policyDatabases(policy.id);
  const asked = (await searchParams).database;
  const chosen = databases.find((row) => row.name === asked);
  const [agents, recent, timezone, stored] = await Promise.all([
    db.agentCredential.count({ where: { serverId: policy.server.id, revokedAt: null } }),
    listJobs({ policyId: policy.id, take: 5 }),
    getTimezone(),
    storedBackups(policy.id, undefined, chosen?.name),
  ]);
  const running = recent.jobs.some((job) => job.status === "QUEUED" || job.status === "RUNNING");

  const database = policy.sourceType !== "DIRECTORY";
  const upcoming = policy.paused ? [] : nextRuns(policy.cron, policy.timezone, 3);
  const linkClass = "font-semibold underline decoration-gold decoration-2 underline-offset-4";

  return (
    <>
      {running && <AutoRefresh seconds={4} />}
      <PageHeader title={policy.name} before={<BackLink href={`/${locale}/backups`} label={t.common.back} />} />
      <div className="mb-5 -mt-2 flex flex-wrap gap-2">
        {policy.paused && <Pill tone="warn">{t.backups.paused}</Pill>}
        <Pill>{t.backups.sourceTypes[policy.sourceType]}</Pill>
        <Pill tone={policy.encrypt ? "pos" : "neutral"}>
          {policy.encrypt ? t.backups.encrypted : t.backups.notEncrypted}
        </Pill>
      </div>

      <div className="animate-rise space-y-5">
        <div className="space-y-2">
          <PolicyActions
            policy={{ id: policy.id, name: policy.name, paused: policy.paused, hasPassphrase: policy.hasPassphrase }}
            canRun={agents > 0 && !running}
          />
          {agents === 0 && <p className="px-1 text-sm text-ink-3">{fmt(t.backups.noAgent, { server: policy.server.name })}</p>}
        </div>

        <Panel
          title={t.jobs.recent}
          action={
            recent.jobs.length > 0 ? (
              <Link href={`/${locale}/history?policy=${policy.id}`} className={`text-sm ${linkClass}`}>
                {t.jobs.all}
              </Link>
            ) : undefined
          }
        >
          {recent.jobs.length === 0 ? (
            <Empty>{t.jobs.none}</Empty>
          ) : (
            <JobList>
              {recent.jobs.map((job) => (
                <JobItem key={job.id} t={t} locale={locale} job={job} timezone={timezone} title="time" />
              ))}
            </JobList>
          )}
        </Panel>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Panel title={t.backups.sectionWhat}>
            <Facts
              items={[
                ...(database
                  ? [
                      { label: t.backups.dbName, value: policy.allDatabases ? t.backups.allDatabases : <bdi className="code">{policy.dbName}</bdi> },
                      ...(policy.dbExcludes.length > 0
                        ? [{ label: t.backups.dbExcludes, value: <bdi className="code">{policy.dbExcludes.join(", ")}</bdi> }]
                        : []),
                      {
                        label: t.backups.dbHost,
                        value: <bdi className="code">{`${policy.dbUser}@${policy.dbHost}:${policy.dbPort}`}</bdi>,
                      },
                    ]
                  : [
                      { label: t.backups.sourcePath, value: <bdi className="code">{policy.sourcePath}</bdi> },
                      {
                        label: t.backups.excludes,
                        value: policy.excludes.length ? (
                          <bdi className="code">{policy.excludes.join(", ")}</bdi>
                        ) : (
                          <span className="text-ink-3">—</span>
                        ),
                      },
                    ]),
                {
                  label: t.backups.server,
                  value: (
                    <Link href={`/${locale}/servers/${policy.server.id}`} className={linkClass}>
                      {policy.server.name}
                    </Link>
                  ),
                },
                {
                  label: t.backups.storage,
                  value: (
                    <>
                      {policy.storages.map((storage) => (
                        <span key={storage.id} className="block">
                          {storage.name} · <bdi className="code">{storage.bucket}</bdi>
                        </span>
                      ))}
                    </>
                  ),
                },
              ]}
            />
          </Panel>

          <Panel title={t.backups.sectionWhen}>
            <p className="font-semibold">{scheduleText(t, policy)}</p>
            <p className="text-sm text-ink-3">{policy.timezone.replaceAll("_", " ")}</p>
            <div className="mt-4 rounded-2xl bg-surface-2 px-4 py-3">
              <p className="text-sm font-medium text-ink-2">{t.backups.nextRuns}</p>
              {upcoming.length > 0 ? (
                <ul className="mt-1 space-y-0.5 font-semibold">
                  {upcoming.map((date) => (
                    <li key={date.getTime()}>{formatRun(t, date, policy.timezone)}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-sm text-ink-3">{t.backups.paused}</p>
              )}
            </div>
            <p className="mt-3 text-sm text-ink-3">
              {policy.lastRunAt
                ? fmt(t.backups.lastRun, { time: formatDateTime(t, policy.lastRunAt, policy.timezone) })
                : t.backups.neverRun}
            </p>
          </Panel>

          <Panel title={t.backups.sectionProtect}>
            <Facts
              items={[
                { label: t.backups.compression, value: t.backups.compressionLevels[String(policy.compressionLevel) as "1" | "6" | "9"] },
                { label: t.backups.encrypt, value: policy.encrypt ? t.backups.encrypted : t.backups.notEncrypted },
                {
                  label: t.backups.testTitle,
                  value: (
                    <>
                      {t.backups.testEvery[policy.testEvery]}
                      <span className="block text-sm font-normal text-ink-3">
                        {policy.lastTestedAt
                          ? fmt(t.backups.testLast, { time: formatDateTime(t, policy.lastTestedAt, timezone) })
                          : t.backups.testNever}
                      </span>
                    </>
                  ),
                },
              ]}
            />
          </Panel>

          <Panel title={t.backups.sectionKeep}>
            <p className="font-semibold">{retentionText(t, policy)}</p>
            {policy.autoClean && <p className="mt-1 text-sm text-ink-2">{t.backups.autoCleanOn}</p>}
            <p className="mt-3 text-sm text-ink-3">{fmt(t.backups.backupsStored, { n: chosen ? databases.reduce((sum, row) => sum + row.count, 0) : (stored?.count ?? 0) })}</p>
          </Panel>
        </div>

        {(policy.allDatabases || databases.length > 0) && (
          <DatabasesPanel t={t} href={`/${locale}/backups/${policy.id}`} databases={databases} chosen={chosen?.name} timezone={timezone} />
        )}

        {stored && (
          <StoredPanel
            t={t}
            locale={locale}
            stored={stored}
            timezone={timezone}
            database={chosen}
            policy={{ id: policy.id, name: policy.name, storage: policy.storages.map((s) => s.name).join(" + ") }}
          />
        )}
      </div>
    </>
  );
}

/** A policy for all databases: what each has in storage. Picking one narrows the list of backups below to it. */
function DatabasesPanel({
  t,
  href,
  databases,
  chosen,
  timezone,
}: {
  t: Dict;
  href: string;
  databases: PolicyDatabaseRow[];
  chosen?: string;
  timezone: string;
}) {
  return (
    <Panel title={t.backups.databasesTitle} action={databases.length > 0 ? <Pill>{databases.length}</Pill> : undefined}>
      {databases.length === 0 ? (
        <Empty>{t.backups.databasesEmpty}</Empty>
      ) : (
        <>
          <p className="-mt-2 text-sm text-ink-3">{t.backups.databasesHint}</p>
          <ul className="-mx-3 mt-2 max-h-96 overflow-y-auto">
            {databases.map((row) => (
              <RowLink key={row.name} href={`${href}?database=${encodeURIComponent(row.name)}#stored`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <bdi className={cx("code min-w-0 break-all", row.name === chosen ? "font-bold" : "font-semibold")}>{row.name}</bdi>
                  <span className="text-sm text-ink-3">
                    {row.last ? formatDateTime(t, row.last.createdAt, timezone) : t.backups.databaseNever}
                  </span>
                  {row.last && <span className="num text-sm text-ink-3">{formatBytes(row.last.size)}</span>}
                  {row.count > 0 && <span className="text-sm text-ink-3">{fmt(t.backups.backupsStored, { n: row.count })}</span>}
                  {row.state === "GONE" && <Pill tone="warn">{t.backups.databaseGone}</Pill>}
                  {row.state === "LEFT_OUT" && <Pill>{t.backups.databaseLeftOut}</Pill>}
                  {row.held && <Pill tone="warn">{t.backups.databaseHeld}</Pill>}
                </div>
              </RowLink>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** How many to list before "and N older". */
const LISTED = 30;

/**
 * The policy's restore points, newest first, with what its keep rule lets go
 * (the retention preview) and the button that deletes those now.
 */
function StoredPanel({
  t,
  locale,
  stored,
  timezone,
  database,
  policy,
}: {
  t: Dict;
  locale: string;
  stored: StoredBackups;
  timezone: string;
  /** Only this one's backups are listed. */
  database?: PolicyDatabaseRow;
  policy: { id: string; name: string; storage: string };
}) {
  const listed = stored.items.slice(0, LISTED);
  const here = `/${locale}/backups/${policy.id}`;
  return (
    <div id="stored" className="scroll-mt-6">
    <Panel title={t.backups.storedTitle} action={stored.items.length > 0 ? <CheckStorageButton policyId={policy.id} /> : undefined}>
      {database && (
        <Link href={here} className="press mb-4 inline-flex min-h-10 items-center gap-1.5 rounded-full bg-surface-2 ps-4 pe-3 text-sm font-semibold">
          <bdi className="code">{database.name}</bdi>
          <X aria-label={t.backups.showAllDatabases} className="size-4 text-ink-3" />
        </Link>
      )}
      {database && database.state !== "COVERED" && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl bg-warn-soft px-4 py-3">
          <div className="min-w-0 flex-1 basis-64">
            <p className="font-semibold">{database.state === "GONE" ? t.backups.goneTitle : t.backups.databaseLeftOut}</p>
            <p className="text-sm text-ink-2">
              {database.state === "GONE"
                ? fmt(t.backups.goneBody, isolate({ name: database.name, time: formatDateTime(t, database.missingSince!, timezone) }))
                : fmt(t.backups.leftOutBody, isolate({ name: database.name }))}
            </p>
          </div>
          <DropDatabaseButton policyId={policy.id} database={database.name} count={database.count} bytes={database.bytes} href={here} />
        </div>
      )}
      {stored.items.length === 0 ? (
        <Empty>{t.backups.storedEmpty}</Empty>
      ) : (
        <>
          <p className="font-semibold">
            <span className="num">{fmt(t.backups.storedSummary, isolate({ n: stored.count, size: formatBytes(stored.bytes) }))}</span>
            {stored.missing > 0 && <span className="ms-2 text-neg">· {fmt(t.backups.missingCount, isolate({ n: stored.missing }))}</span>}
          </p>
          <p className="text-sm text-ink-3">
            {stored.checkedSince
              ? fmt(t.backups.checkedAt, { time: formatRelative(t, stored.checkedSince) })
              : t.backups.notCheckedYet}
          </p>

          {stored.holds.map((hold) => (
            <div key={hold.database ?? ""} className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-warn-soft px-4 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <p className="font-semibold">
                  {hold.database !== null && (
                    <>
                      <bdi className="code">{hold.database}</bdi> ·{" "}
                    </>
                  )}
                  {t.backups.holdTitle}
                </p>
                <p className="text-sm text-ink-2">{t.backups.holdBody}</p>
                {hold.jobId && (
                  <Link
                    href={`/${locale}/history/${hold.jobId}`}
                    className="mt-1 inline-block text-sm font-semibold underline decoration-gold decoration-2 underline-offset-4"
                  >
                    {t.backups.holdOpen}
                  </Link>
                )}
              </div>
              <ReleaseHoldButton
                policyId={policy.id}
                name={policy.name}
                heldAt={hold.at.getTime()}
                database={hold.database}
                count={hold.expired.count}
                bytes={hold.expired.bytes}
              />
            </div>
          ))}

          {/* Deleting is for the whole policy, so not while one database's backups are listed. */}
          {stored.expiredCount > 0 && !database && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-warn-soft px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {fmt(
                    stored.expiredCount === 1 ? t.backups.expiredNoticeOne : t.backups.expiredNotice,
                    isolate({ n: stored.expiredCount, size: formatBytes(stored.expiredBytes) }),
                  )}
                </p>
                <p className="text-sm text-ink-2">{stored.autoClean ? t.backups.expiredAuto : t.backups.expiredManual}</p>
              </div>
              <DeleteExpiredButton
                policyId={policy.id}
                name={policy.name}
                storage={policy.storage}
                count={stored.expiredCount}
                bytes={stored.expiredBytes}
              />
            </div>
          )}

          {stored.missing > 0 && <p className="mt-4 rounded-2xl bg-neg-soft px-4 py-3 text-sm text-neg">{t.backups.missingNote}</p>}

          <ul className="-mx-3 mt-3">
            {listed.map((item) => {
              const body = (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {item.database !== null && !database && <bdi className="code">{item.database}</bdi>}
                  <span className={item.expired || item.status === "MISSING" ? "text-ink-2" : "font-semibold"}>
                    {formatDateTime(t, item.createdAt, timezone)}
                  </span>
                  <span className="num text-sm text-ink-3">{formatBytes(item.size)}</span>
                  {item.latest && <Pill tone="pos">{t.backups.latest}</Pill>}
                  {item.expired && <Pill tone="warn">{t.backups.expired}</Pill>}
                  {(stored.manyStorages || item.copies.length > 1) && (
                    <span className="flex flex-wrap items-center gap-x-2 text-sm text-ink-3">
                      {item.copies.map((copy) => (
                        <span key={copy.id} className="inline-flex items-center gap-1">
                          {copy.status === "VERIFIED" ? (
                            <Check aria-label={t.jobs.artifactStatus.VERIFIED} className="size-3.5 text-pos" />
                          ) : (
                            <X aria-label={t.jobs.artifactStatus[copy.status]} className="size-3.5 text-neg" />
                          )}
                          <bdi>{copy.storage}</bdi>
                        </span>
                      ))}
                    </span>
                  )}
                  {item.inUse && <Pill tone="live">{t.backups.inUse}</Pill>}
                  {item.status === "MISSING" && <ArtifactStatusPill t={t} status="MISSING" />}
                </div>
              );
              // A restore point opens its restore page; a missing one, the run that made it.
              const href =
                item.status === "VERIFIED" ? `/${locale}/restore/${item.id}` : item.jobId ? `/${locale}/history/${item.jobId}` : null;
              return href ? (
                <RowLink key={item.id} href={href}>
                  {body}
                </RowLink>
              ) : (
                <li key={item.id} className="px-3 py-3">
                  {body}
                </li>
              );
            })}
          </ul>
          {stored.items.length > LISTED && (
            <p className="px-1 pt-2 text-sm text-ink-3">{fmt(t.backups.moreStored, { n: stored.items.length - LISTED })}</p>
          )}
        </>
      )}
    </Panel>
    </div>
  );
}
