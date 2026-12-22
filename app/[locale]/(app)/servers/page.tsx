import { Suspense } from "react";
import type { Metadata } from "next";
import { CardFacts, CardGrid, CardLink, CardTitle, Column } from "@/components/parts";
import { AddServer } from "@/components/server-ui";
import { ServerStatusPill } from "@/components/status";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatBytes, formatRelative } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import { listServers } from "@/lib/server/servers";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.servers.title };
}

export default function ServersPage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Servers />
      </Suspense>
    </Column>
  );
}

async function Servers() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const servers = await listServers();

  if (servers.length === 0) {
    return (
      <>
        <PageHeader title={t.servers.title} />
        <AddServer empty />
      </>
    );
  }

  const none = <span className="text-ink-3">{t.servers.notReported}</span>;

  return (
    <>
      <PageHeader title={t.servers.title} action={<AddServer empty={false} />} />
      <CardGrid>
        {servers.map((server) => (
          <CardLink
            key={server.id}
            href={`/${locale}/servers/${server.id}`}
            meta={
              <>
                {server.lastSeenAt && (
                  <span>{fmt(t.servers.lastSeen, { time: formatRelative(t, server.lastSeenAt) })}</span>
                )}
                <span>{fmt(t.servers.policiesCount, { n: server._count.policies })}</span>
              </>
            }
          >
            <CardTitle
              title={server.name}
              sub={t.servers.environments[server.environment]}
              badge={<ServerStatusPill t={t} status={server.status} />}
            />
            <CardFacts
              items={[
                {
                  label: t.servers.hostname,
                  value: server.hostname ? <bdi className="code">{server.hostname}</bdi> : none,
                },
                {
                  label: t.servers.system,
                  value: server.os ? `${server.os}${server.arch ? ` · ${server.arch}` : ""}` : none,
                },
                {
                  label: t.servers.diskFree,
                  value:
                    server.diskFreeBytes !== null ? (
                      <span className="num">{formatBytes(Number(server.diskFreeBytes))}</span>
                    ) : (
                      none
                    ),
                },
              ]}
            />
          </CardLink>
        ))}
      </CardGrid>
    </>
  );
}
