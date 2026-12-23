import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { CodeBlock } from "@/components/form";
import { Column, Facts, Panel, Pill } from "@/components/parts";
import { DownloadButton, RestoreForm } from "@/components/restore-form";
import { ArtifactStatusPill } from "@/components/status";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatBytes, formatDateTime, formatRelative } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import { getRestorePoint } from "@/lib/server/restore";
import { getTimezone } from "@/lib/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.restore.title };
}

export default function RestorePointPage({ params }: PageProps<"/[locale]/restore/[artifactId]">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <RestorePointScreen params={params} />
      </Suspense>
    </Column>
  );
}

/** One restore point: what it is, the restore form, and the download. */
async function RestorePointScreen({ params }: Pick<PageProps<"/[locale]/restore/[artifactId]">, "params">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const { artifactId } = await params;
  const [point, timezone] = await Promise.all([getRestorePoint(artifactId), getTimezone()]);
  if (!point) notFound();
  const policy = point.policy;
  const { source } = point;
  const database = source.type !== "DIRECTORY";
  const usable = point.status === "VERIFIED";
  const linkClass = "font-semibold underline decoration-gold decoration-2 underline-offset-4";
  const originalServer = point.servers.find((s) => s.id === source.serverId)?.name ?? "—";

  return (
    <>
      <PageHeader
        title={fmt(t.restore.pageTitle, { name: policy.name })}
        before={<BackLink href={`/${locale}/restore`} label={t.common.back} />}
      />
      <div className="mb-5 -mt-2 flex flex-wrap items-center gap-2">
        <Pill>{fmt(t.restore.backupFrom, { time: formatDateTime(t, point.createdAt, timezone) })}</Pill>
        {point.latest && usable && <Pill tone="pos">{t.restore.latest}</Pill>}
        {point.encrypted && <Pill>{t.restore.encrypted}</Pill>}
        {!usable && <ArtifactStatusPill t={t} status={point.status} />}
      </div>

      <div className="grid animate-rise grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Panel title={t.restore.sectionBackup}>
            <Facts
              items={[
                {
                  label: t.jobs.policy,
                  value: (
                    <Link href={`/${locale}/backups/${policy.id}`} className={linkClass}>
                      {policy.name}
                    </Link>
                  ),
                },
                {
                  label: database ? t.backups.dbName : t.backups.sourcePath,
                  value: point.sourceKnown ? <bdi className="code">{source.name}</bdi> : <span className="text-ink-3">—</span>,
                },
                { label: t.jobs.server, value: originalServer },
                { label: t.jobs.size, value: <span className="num">{formatBytes(point.size)}</span> },
                { label: t.jobs.encryption, value: point.encrypted ? t.backups.encrypted : t.backups.notEncrypted },
                {
                  label: t.jobs.location,
                  value: (
                    <span>
                      {point.storage.name} · <bdi className="code">{point.storage.bucket}</bdi>
                    </span>
                  ),
                },
                ...(point.otherCopies.length > 0
                  ? [
                      {
                        label: t.restore.otherCopy,
                        value: point.otherCopies.map((copy) => (
                          <span key={copy.id} className="block">
                            <Link href={`/${locale}/restore/${copy.id}`} className={linkClass}>
                              {copy.storage.name}
                            </Link>
                          </span>
                        )),
                      },
                    ]
                  : []),
                {
                  label: t.jobs.checkedInStorage,
                  value: point.checkedAt ? formatRelative(t, point.checkedAt) : <span className="text-ink-3">—</span>,
                },
                ...(point.jobId
                  ? [
                      {
                        label: t.jobs.title,
                        value: (
                          <Link href={`/${locale}/history/${point.jobId}`} className={linkClass}>
                            {formatDateTime(t, point.createdAt, timezone)}
                          </Link>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
            <p className="mt-4 text-sm text-ink-3">{t.jobs.sha256}</p>
            <p className="mt-0.5 break-all">
              <bdi className="code text-sm">{point.sha256}</bdi>
            </p>
          </Panel>

          {usable && (
            <Panel title={t.restore.downloadTitle} action={<DownloadButton artifactId={point.id} />}>
              <p className="text-sm text-ink-2">{t.restore.downloadHint}</p>
              {point.encrypted && (
                <div className="mt-4 space-y-2">
                  <p className="text-sm text-ink-2">{t.restore.downloadEncrypted}</p>
                  <CodeBlock value={`node agent.js decrypt <file>.${point.format} --gunzip`} />
                  <a href="/api/agent/v1/agent.js" download className={`text-sm ${linkClass}`}>
                    {t.restore.getAgent}
                  </a>
                </div>
              )}
            </Panel>
          )}
        </div>

        {usable ? (
          <RestoreForm
            artifactId={point.id}
            source={source}
            sourceKnown={point.sourceKnown}
            policyUser={point.policyAccount ? (policy.dbUser ?? "") : null}
            policyServerId={policy.serverId}
            servers={point.servers}
            defaultTarget={point.defaultTarget}
          />
        ) : (
          <Panel className="!bg-neg-soft">
            <p className="text-neg">{t.errors.backupUnavailable}</p>
          </Panel>
        )}
      </div>
    </>
  );
}
