import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { Column } from "@/components/parts";
import { PolicyForm } from "@/components/policy-form";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { TIER_DEFAULTS } from "@/lib/retention";
import { policyChoices, type PolicyInput } from "@/lib/server/policies";
import { getTimezone } from "@/lib/server/settings";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.backups.newTitle };
}

export default function NewPolicyPage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <NewPolicy />
      </Suspense>
    </Column>
  );
}

async function NewPolicy() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const [{ servers, storage }, timezone] = await Promise.all([policyChoices(), getTimezone()]);
  if (servers.length === 0 || storage.length === 0) redirect(`/${locale}/backups`);

  const initial: PolicyInput = {
    name: "",
    serverId: servers.length === 1 ? servers[0].id : "",
    storageId: storage.length === 1 ? storage[0].id : "",
    extraStorageIds: [],
    sourceType: "MYSQL",
    dbHost: "127.0.0.1",
    dbPort: "3306",
    dbUser: "",
    dbPassword: "",
    dbName: "",
    allDatabases: false,
    dbExcludes: "",
    sourcePath: "",
    excludes: "",
    frequency: "DAILY",
    time: "02:00",
    weekday: 0,
    monthDay: 1,
    cron: "",
    timezone,
    compressionLevel: 6,
    encrypt: true,
    retentionMode: "TIERED",
    retentionValue: 30,
    ...TIER_DEFAULTS,
    autoClean: false,
    testEvery: "OFF",
    testDbUser: "",
    testDbPassword: "",
  };

  return (
    <>
      <PageHeader title={t.backups.newTitle} before={<BackLink href={`/${locale}/backups`} label={t.common.back} />} />
      <PolicyForm
        policyId={null}
        initial={initial}
        hasDbPassword={false}
        hasPassphrase={false}
        hasTestDbPassword={false}
        servers={servers}
        storage={storage}
        snapshot={null}
        timezones={Intl.supportedValuesOf("timeZone")}
      />
    </>
  );
}
