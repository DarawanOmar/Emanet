import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArchiveRestore, DatabaseBackup, FolderArchive, X } from "lucide-react";
import { AutoRefresh } from "@/components/app-events";
import { JobItem, JobList } from "@/components/jobs";
import { Column, Panel, Pill, RowLink } from "@/components/parts";
import { EmptyState, PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatBytes, formatDateTime } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import { listJobs } from "@/lib/server/jobs";
import { restorePoints } from "@/lib/server/restore";
import { getTimezone } from "@/lib/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.restore.title };
}

export default function RestorePage({ searchParams }: PageProps<"/[locale]/restore">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <RestoreCenter searchParams={searchParams} />
      </Suspense>
    </Column>
  );
}

const one = (value: string | string[] | undefined) => (typeof value === "string" && value ? value : undefined);

/** Restore points by policy (newest first), and the restores that ran. */
async function RestoreCenter({ searchParams }: Pick<PageProps<"/[locale]/restore">, "searchParams">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const policyId = one((await searchParams).policy);
  const [policies, recent, timezone] = await Promise.all([
    restorePoints({ policyId, perPolicy: policyId ? 500 : 5 }),
    listJobs({ filter: "restores", take: 5 }),
    getTimezone(),
  ]);
  const base = `/${locale}/restore`;
  const linkClass = "text-sm font-semibold underline decoration-gold decoration-2 underline-offset-4";

  if (policies.length === 0 && recent.jobs.length === 0) {
    return (
      <>
        <PageHeader title={t.restore.title} />
        <EmptyState icon={ArchiveRestore} title={t.restore.emptyTitle}>
          {t.restore.emptyBody}
        </EmptyState>
      </>
    );
  }

  const live = recent.jobs.some((job) => job.status === "QUEUED" || job.status === "RUNNING");
  return (
    <>
      {live && <AutoRefresh seconds={4} />}
      <PageHeader title={t.restore.title} />
      <div className="animate-rise space-y-5">
        {policyId && policies[0] && (
          <Link
            href={base}
            className="press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-surface-2 ps-4 pe-3 text-sm font-semibold"
          >
            {policies[0].name}
            <X aria-label={t.common.close} className="size-4 text-ink-3" />
          </Link>
        )}

        {!policyId && recent.jobs.length > 0 && (
          <Panel
            title={t.restore.recentTitle}
            action={
              <Link href={`/${locale}/history?filter=restores`} className={linkClass}>
                {t.jobs.all}
              </Link>
            }
          >
            <JobList>
              {recent.jobs.map((job) => (
                <JobItem key={job.id} t={t} locale={locale} job={job} timezone={timezone} />
              ))}
            </JobList>
          </Panel>
        )}

        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
          {policies.map((policy) => {
            const Icon = policy.sourceType === "DIRECTORY" ? FolderArchive : DatabaseBackup;
            const more = policy._count.artifacts - policy.artifacts.length;
            return (
              <Panel
                key={policy.id}
                title={policy.name}
                action={
                  more > 0 ? (
                    <Link href={`${base}?policy=${policy.id}`} className={linkClass}>
                      {fmt(t.restore.showAll, { n: policy._count.artifacts })}
                    </Link>
                  ) : undefined
                }
              >
                <p className="-mt-2 mb-3 flex min-w-0 items-center gap-2 text-sm text-ink-2">
                  <Icon aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
                  <span className="truncate">
                    {policy.server.name} ·{" "}
                    <bdi className="code">{policy.sourceType === "DIRECTORY" ? policy.sourcePath : policy.dbName}</bdi>
                  </span>
                </p>
                <ul className="-mx-3">
                  {policy.artifacts.map((point, index) => (
                    <RowLink key={point.id} href={`${base}/${point.id}`}>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="font-semibold">{formatDateTime(t, point.createdAt, timezone)}</span>
                        <span className="num text-sm text-ink-3">{formatBytes(point.size)}</span>
                        {index === 0 && <Pill tone="pos">{t.restore.latest}</Pill>}
                        {point.encrypted && <Pill>{t.restore.encrypted}</Pill>}
                      </div>
                    </RowLink>
                  ))}
                </ul>
              </Panel>
            );
          })}
        </div>
      </div>
    </>
  );
}
