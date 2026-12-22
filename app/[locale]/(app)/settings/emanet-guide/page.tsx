import { Suspense } from "react";
import type { Metadata } from "next";
import { BackLink } from "@/components/back-link";
import { GuideFilm } from "@/components/emanet-guide/film";
import { EmanetGuide } from "@/components/emanet-guide/guide";
import { Column } from "@/components/parts";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.settings.emanetGuide };
}

/** Settings → Emanet guide: how the app, the worker and the agent work, as a film and in plain English. */
export default function EmanetGuidePage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Guide />
      </Suspense>
    </Column>
  );
}

async function Guide() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  // The install command in the guide shows this app's real address.
  const appUrl = (process.env.APP_URL || "https://backup.example.com").replace(/\/+$/, "");

  return (
    <>
      <PageHeader
        title={t.settings.emanetGuide}
        before={<BackLink href={`/${locale}/settings`} label={t.common.back} />}
      />
      <GuideFilm />
      {locale !== "en" && <p className="-mt-2 mb-4 text-sm text-ink-3">{t.settings.emanetGuideEnglish}</p>}
      <EmanetGuide appUrl={appUrl} />
    </>
  );
}
