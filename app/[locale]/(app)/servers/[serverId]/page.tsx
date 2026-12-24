import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/app-events";
import { BackLink } from "@/components/back-link";
import { JobItem, JobList } from "@/components/jobs";
import { Column, Empty, Facts, Panel, Pill, RowLink } from "@/components/parts";
import { InstallCard, ServerActions } from "@/components/server-ui";
import { ServerStatusPill } from "@/components/status";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatBytes, formatDateTime, formatRelative } from "@/lib/format";
import { fmt, isolate } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import { db } from "@/lib/server/db";
import { listJobs } from "@/lib/server/jobs";
import { getServer } from "@/lib/server/servers";
import { getAgentAutoUpdate, getTimezone } from "@/lib/server/settings";
import { agentRelease } from "@/lib/server/agent-release";
import { versionAtLeast } from "@/lib/agent-protocol";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.servers.title };
}

export default function ServerPage({ params }: PageProps<"/[locale]/servers/[serverId]">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <ServerDetail params={params} />
      </Suspense>
    </Column>
  );
}

async function ServerDetail({ params }: Pick<PageProps<"/[locale]/servers/[serverId]">, "params">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const { serverId } = await params;
  const [server, timezone, recent, policies, release, autoUpdate] = await Promise.all([
    getServer(serverId),
    getTimezone(),
    listJobs({ serverId, take: 5 }),
    db.backupPolicy.findMany({
      where: { serverId },
      select: { id: true, name: true, sourceType: true, paused: true },
      orderBy: { createdAt: "asc" },
    }),
    agentRelease(),
    getAgentAutoUpdate(),
  ]);
  if (!server) notFound();
  const outdated = !!(release && server.agentVersion && !versionAtLeast(server.agentVersion, release.version));

  const none = <span className="text-ink-3">{t.servers.notReported}</span>;
  const running = recent.jobs.some((job) => job.status === "QUEUED" || job.status === "RUNNING");

  return (
    <>
      {running && <AutoRefresh seconds={4} />}
      <PageHeader
        title={server.name}
        before={<BackLink href={`/${locale}/servers`} label={t.common.back} />}
      />
      <div className="mb-5 -mt-2 flex flex-wrap gap-2">
        <ServerStatusPill t={t} status={server.status} />
        <Pill>{t.servers.environments[server.environment]}</Pill>
      </div>

      <div className="grid animate-rise grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          {server.status !== "online" && <InstallCard serverId={server.id} timezone={timezone} />}
          <Panel title={t.servers.details}>
            <Facts
              items={[
                { label: t.servers.hostname, value: server.hostname ? <bdi className="code">{server.hostname}</bdi> : none },
                {
                  label: t.servers.system,
                  value: server.os ? `${server.os}${server.arch ? ` · ${server.arch}` : ""}` : none,
                },
                {
                  label: t.servers.agentVersion,
                  value: server.agentVersion ? (
                    <span>
                      <span className="num">{server.agentVersion}</span>
                      {outdated && release && (
                        <span className="mt-1 block text-sm text-warn">
                          {fmt(autoUpdate ? t.servers.updateAuto : t.servers.updateManual, { version: release.version })}
                        </span>
                      )}
                    </span>
                  ) : (
                    none
                  ),
                },
                { label: t.servers.address, value: server.ipAddress ? <bdi className="code">{server.ipAddress}</bdi> : none },
                {
                  label: t.servers.diskFree,
                  value:
                    server.diskFreeBytes === null ? (
                      none
                    ) : server.diskTotalBytes ? (
                      fmt(
                        t.servers.diskOf,
                        isolate({ free: formatBytes(Number(server.diskFreeBytes)), total: formatBytes(Number(server.diskTotalBytes)) }),
                      )
                    ) : (
                      <span className="num">{formatBytes(Number(server.diskFreeBytes))}</span>
                    ),
                },
                {
                  label: t.servers.connectedSince,
                  value: server.enrolledAt ? formatDateTime(t, server.enrolledAt, timezone) : none,
                },
              ]}
            />
            {server.lastSeenAt && (
              <p className="mt-4 text-sm text-ink-3">
                {fmt(t.servers.lastSeen, { time: formatRelative(t, server.lastSeenAt) })}
              </p>
            )}
            {server.notes && <p className="mt-4 rounded-2xl bg-surface-2 px-4 py-3 text-ink-2">{server.notes}</p>}
          </Panel>
        </div>

        <div className="space-y-5">
          <Panel title={t.servers.policiesTitle}>
            {policies.length === 0 ? (
              <Empty>{t.servers.noPolicies}</Empty>
            ) : (
              <ul className="-mx-3">
                {policies.map((policy) => (
                  <RowLink key={policy.id} href={`/${locale}/backups/${policy.id}`}>
                    <p className="flex items-center gap-2">
                      <span className="truncate font-semibold">{policy.name}</span>
                      {policy.paused && <Pill tone="warn">{t.backups.paused}</Pill>}
                    </p>
                    <p className="text-sm text-ink-3">{t.backups.sourceTypes[policy.sourceType]}</p>
                  </RowLink>
                ))}
              </ul>
            )}
          </Panel>
          {recent.jobs.length > 0 && (
            <Panel title={t.jobs.recent}>
              <JobList>
                {recent.jobs.map((job) => (
                  <JobItem key={job.id} t={t} locale={locale} job={job} timezone={timezone} />
                ))}
              </JobList>
            </Panel>
          )}
          <ServerActions
            server={{ id: server.id, name: server.name, environment: server.environment, notes: server.notes ?? "" }}
            canRevoke={server._count.credentials > 0}
          />
        </div>
      </div>
    </>
  );
}
