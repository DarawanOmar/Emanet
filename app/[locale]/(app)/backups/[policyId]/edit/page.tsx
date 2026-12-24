import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { Column } from "@/components/parts";
import { PolicyForm } from "@/components/policy-form";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { getPolicy, policyChoices, type PolicyInput } from "@/lib/server/policies";
import { retentionSnapshot } from "@/lib/server/retention";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.backups.editTitle };
}

export default function EditPolicyPage({ params }: PageProps<"/[locale]/backups/[policyId]/edit">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <EditPolicy params={params} />
      </Suspense>
    </Column>
  );
}

async function EditPolicy({ params }: Pick<PageProps<"/[locale]/backups/[policyId]/edit">, "params">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const { policyId } = await params;
  const [policy, { servers, storage }, snapshot] = await Promise.all([getPolicy(policyId), policyChoices(), retentionSnapshot(policyId)]);
  if (!policy) notFound();

  const timezones = Intl.supportedValuesOf("timeZone");
  const initial: PolicyInput = {
    name: policy.name,
    serverId: policy.server.id,
    storageId: policy.storage.id,
    extraStorageIds: policy.storages.slice(1).map((storage) => storage.id),
    sourceType: policy.sourceType,
    dbHost: policy.dbHost ?? "127.0.0.1",
    dbPort: String(policy.dbPort ?? 3306),
    dbUser: policy.dbUser ?? "",
    dbPassword: "",
    dbName: policy.dbName ?? "",
    allDatabases: policy.allDatabases,
    dbExcludes: policy.dbExcludes.join("\n"),
    sourcePath: policy.sourcePath ?? "",
    excludes: policy.excludes.join("\n"),
    frequency: policy.frequency,
    time: policy.scheduleTime,
    weekday: policy.weekday ?? 0,
    monthDay: policy.monthDay ?? 1,
    cron: policy.frequency === "CUSTOM" ? policy.cron : "",
    timezone: policy.timezone,
    compressionLevel: policy.compressionLevel,
    encrypt: policy.encrypt,
    retentionMode: policy.retentionMode,
    retentionValue: policy.retentionValue,
    keepDaily: policy.keepDaily,
    keepWeekly: policy.keepWeekly,
    keepMonthly: policy.keepMonthly,
    autoClean: policy.autoClean,
    testEvery: policy.testEvery,
    testDbUser: policy.testDbUser ?? "",
    testDbPassword: "",
  };

  return (
    <>
      <PageHeader
        title={t.backups.editTitle}
        before={<BackLink href={`/${locale}/backups/${policy.id}`} label={t.common.back} />}
      />
      <PolicyForm
        policyId={policy.id}
        initial={initial}
        hasDbPassword={policy.hasDbPassword}
        hasPassphrase={policy.hasPassphrase}
        hasTestDbPassword={policy.hasTestDbPassword}
        servers={servers}
        storage={storage}
        snapshot={snapshot}
        // Keep a zone the runtime no longer lists (renamed zones) selectable.
        timezones={timezones.includes(policy.timezone) ? timezones : [policy.timezone, ...timezones]}
      />
    </>
  );
}
