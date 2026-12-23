import { Suspense } from "react";
import type { Metadata } from "next";
import { Column } from "@/components/parts";
import { DRIVE_RESULTS, type DriveResult } from "@/lib/drive-results";
import { StorageScreen, type StorageView } from "@/components/storage-screen";
import { ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatRelative } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import { redirectUri } from "@/lib/server/drive";
import { listStorage } from "@/lib/server/storage";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.storage.title };
}

export default function StoragePage({ searchParams }: PageProps<"/[locale]/storage">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Storage searchParams={searchParams} />
      </Suspense>
    </Column>
  );
}

async function Storage({ searchParams }: Pick<PageProps<"/[locale]/storage">, "searchParams">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  // Set by /api/google/callback, on the way back from Google.
  const { drive } = await searchParams;
  const driveResult = DRIVE_RESULTS.find((result): result is DriveResult => result === drive) ?? null;
  const rows: StorageView[] = (await listStorage()).map((row) => ({
    id: row.id,
    name: row.name,
    provider: row.provider,
    endpoint: row.endpoint,
    region: row.region,
    bucket: row.bucket,
    prefix: row.prefix,
    forcePathStyle: row.forcePathStyle,
    accessKeyId: row.accessKeyId,
    driveEmail: row.driveEmail,
    status: row.status,
    checkedText: row.lastCheckedAt
      ? fmt(t.storage.checked, { time: formatRelative(t, row.lastCheckedAt) })
      : null,
    lastError: row.lastError,
    policies: row._count.policies + row._count.secondPolicies,
  }));
  return <StorageScreen rows={rows} redirectUri={redirectUri()} driveResult={driveResult} />;
}
