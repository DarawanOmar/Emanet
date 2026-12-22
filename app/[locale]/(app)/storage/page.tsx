import { Suspense } from "react";
import type { Metadata } from "next";
import { Column } from "@/components/parts";
import { StorageScreen, type StorageView } from "@/components/storage-screen";
import { ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { formatRelative } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { getI18n } from "@/lib/i18n/server";
import { listStorage } from "@/lib/server/storage";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.storage.title };
}

export default function StoragePage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Storage />
      </Suspense>
    </Column>
  );
}

async function Storage() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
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
    status: row.status,
    checkedText: row.lastCheckedAt
      ? fmt(t.storage.checked, { time: formatRelative(t, row.lastCheckedAt) })
      : null,
    lastError: row.lastError,
    policies: row._count.policies,
  }));
  return <StorageScreen rows={rows} />;
}
