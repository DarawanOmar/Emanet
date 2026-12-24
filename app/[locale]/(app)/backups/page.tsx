import { Suspense } from "react";
import type { Metadata } from "next";
import { DatabaseBackup, Plus } from "lucide-react";
import { CardFacts, CardGrid, CardLink, CardTitle, Column, Pill } from "@/components/parts";
import { ButtonLink, EmptyState, PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatRelative } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import { retentionText, scheduleText } from "@/lib/policy-text";
import { listPolicies, policyChoices } from "@/lib/server/policies";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.backups.title };
}

export default function BackupsPage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Backups />
      </Suspense>
    </Column>
  );
}

async function Backups() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const [policies, choices] = await Promise.all([listPolicies(), policyChoices()]);
  const base = `/${locale}`;

  // A policy needs a server and a storage: say which is missing instead of an empty form.
  const missing =
    choices.servers.length === 0
      ? { text: t.backups.needsServer, href: `${base}/servers`, label: t.servers.add }
      : choices.storage.length === 0
        ? { text: t.backups.needsStorage, href: `${base}/storage`, label: t.storage.add }
        : null;
  const addButton = missing ? (
    <ButtonLink href={missing.href} size="sm">
      {missing.label}
    </ButtonLink>
  ) : (
    <ButtonLink href={`${base}/backups/new`} size="sm">
      <Plus aria-hidden className="size-4" strokeWidth={2.5} />
      {t.backups.add}
    </ButtonLink>
  );

  if (policies.length === 0) {
    return (
      <>
        <PageHeader title={t.backups.title} />
        <EmptyState icon={DatabaseBackup} title={t.backups.emptyTitle} action={addButton}>
          {t.backups.emptyBody}
          {missing && <span className="mt-2 block font-semibold text-ink">{missing.text}</span>}
        </EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHeader title={t.backups.title} action={addButton} />
      <CardGrid>
        {policies.map((policy) => {
          const database = policy.sourceType !== "DIRECTORY";
          return (
            <CardLink
              key={policy.id}
              href={`${base}/backups/${policy.id}`}
              meta={
                <>
                  {policy.nextRunAt && !policy.paused && (
                    <span>{fmt(t.backups.nextRun, { time: formatRelative(t, policy.nextRunAt) })}</span>
                  )}
                  <span>{retentionText(t, policy)}</span>
                  <span>{fmt(t.backups.backupsStored, { n: policy.backups })}</span>
                </>
              }
            >
              <CardTitle
                title={policy.name}
                sub={t.backups.sourceTypes[policy.sourceType]}
                badge={policy.paused ? <Pill tone="warn">{t.backups.paused}</Pill> : undefined}
              />
              <CardFacts
                items={[
                  {
                    label: database ? t.backups.dbName : t.backups.sourcePath,
                    value: policy.allDatabases ? t.backups.allDatabases : <bdi className="code">{database ? policy.dbName : policy.sourcePath}</bdi>,
                  },
                  { label: t.backups.server, value: policy.server.name },
                  { label: t.backups.storage, value: policy.storages.map((s) => s.name).join(" + ") },
                  { label: t.backups.frequency, value: scheduleText(t, policy) },
                ]}
              />
            </CardLink>
          );
        })}
      </CardGrid>
    </>
  );
}
