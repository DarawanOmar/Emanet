import { Suspense } from "react";
import type { Metadata } from "next";
import { BackLink } from "@/components/back-link";
import { Column, Empty } from "@/components/parts";
import { Card, PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { listAudit } from "@/lib/server/audit";
import { getTimezone } from "@/lib/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.audit.title };
}

export default function AuditPage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Audit />
      </Suspense>
    </Column>
  );
}

async function Audit() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const [events, timezone] = await Promise.all([listAudit(200), getTimezone()]);
  const actions = t.audit.actions as Record<string, string>;

  return (
    <>
      <PageHeader title={t.audit.title} before={<BackLink href={`/${locale}/settings`} label={t.common.back} />} />
      <Card className="animate-rise !p-2">
        {events.length === 0 ? (
          <Empty>{t.audit.empty}</Empty>
        ) : (
          <ol>
            {events.map((event) => (
              <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 rounded-2xl px-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">
                    {actions[event.action] ?? event.action}
                    {event.targetName && <span className="font-medium text-ink-2"> · {event.targetName}</span>}
                  </p>
                  <p className="text-sm text-ink-3">
                    {event.actorName ?? t.audit.system}
                    {event.ip && (
                      <>
                        {" · "}
                        <bdi className="code">{event.ip}</bdi>
                      </>
                    )}
                  </p>
                </div>
                <time dateTime={event.at.toISOString()} className="shrink-0 text-sm text-ink-3">
                  {formatDateTime(t, event.at, timezone)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </>
  );
}
