import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { History, X } from "lucide-react";
import { AutoRefresh } from "@/components/app-events";
import { JobItem, JobList } from "@/components/jobs";
import { Column, Empty } from "@/components/parts";
import { ButtonLink, Card, EmptyState, PageHeader, ScreenSkeleton, cx } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { db } from "@/lib/server/db";
import { JOB_FILTERS, listJobs, type JobFilter } from "@/lib/server/jobs";
import { getTimezone } from "@/lib/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.history.title };
}

export default function HistoryPage({ searchParams }: PageProps<"/[locale]/history">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <HistoryList searchParams={searchParams} />
      </Suspense>
    </Column>
  );
}

const one = (value: string | string[] | undefined) => (typeof value === "string" && value ? value : undefined);

async function HistoryList({ searchParams }: Pick<PageProps<"/[locale]/history">, "searchParams">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const params = await searchParams;
  const filterParam = one(params.filter);
  const filter: JobFilter = JOB_FILTERS.includes(filterParam as JobFilter) ? (filterParam as JobFilter) : "all";
  const policyId = one(params.policy);
  const before = one(params.before);

  const [{ jobs, more }, timezone, policy, anyRun] = await Promise.all([
    listJobs({ filter, policyId, before }),
    getTimezone(),
    policyId ? db.backupPolicy.findUnique({ where: { id: policyId }, select: { id: true, name: true } }) : null,
    db.job.count({ take: 1 }),
  ]);

  if (anyRun === 0) {
    return (
      <>
        <PageHeader title={t.history.title} />
        <EmptyState icon={History} title={t.history.emptyTitle}>
          {t.history.emptyBody}
        </EmptyState>
      </>
    );
  }

  const base = `/${locale}/history`;
  const href = (changes: { filter?: JobFilter; policy?: string | null; before?: string | null }) => {
    const query = new URLSearchParams();
    const f = changes.filter ?? filter;
    const p = changes.policy === null ? undefined : (changes.policy ?? policyId);
    if (f !== "all") query.set("filter", f);
    if (p) query.set("policy", p);
    if (changes.before) query.set("before", changes.before);
    const text = query.toString();
    return text ? `${base}?${text}` : base;
  };
  const live = !before && jobs.some((job) => job.status === "RUNNING" || job.status === "QUEUED");

  return (
    <>
      {live && <AutoRefresh seconds={4} />}
      <PageHeader title={t.history.title} />

      <nav aria-label={t.history.title} className="mb-4 flex flex-wrap items-center gap-2">
        {JOB_FILTERS.map((option) => (
          <Link
            key={option}
            href={href({ filter: option, before: null })}
            aria-current={option === filter ? "page" : undefined}
            className={cx(
              "press inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold",
              option === filter ? "bg-btn text-btn-ink" : "bg-surface text-ink-2 shadow-card hover:text-ink",
            )}
          >
            {t.history.filters[option]}
          </Link>
        ))}
        {policy && (
          <Link
            href={href({ policy: null, before: null })}
            className="press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-surface-2 ps-4 pe-3 text-sm font-semibold text-ink"
          >
            {policy.name}
            <X aria-label={t.common.close} className="size-4 text-ink-3" />
          </Link>
        )}
      </nav>

      <Card className="animate-rise !px-5 !py-2">
        {jobs.length === 0 ? (
          <Empty>{t.history.filteredEmpty}</Empty>
        ) : (
          <JobList>
            {jobs.map((job) => (
              <JobItem key={job.id} t={t} locale={locale} job={job} timezone={timezone} />
            ))}
          </JobList>
        )}
      </Card>

      {(more || before) && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {before && (
            <ButtonLink href={href({ before: null })} variant="ghost" size="sm">
              {t.history.newest}
            </ButtonLink>
          )}
          {more && (
            <ButtonLink href={href({ before: jobs[jobs.length - 1].id })} variant="soft" size="sm">
              {t.history.older}
            </ButtonLink>
          )}
        </div>
      )}
    </>
  );
}
