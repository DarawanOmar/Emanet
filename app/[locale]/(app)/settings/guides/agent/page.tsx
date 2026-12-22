import { Suspense } from "react";
import type { Metadata } from "next";
import { BackLink } from "@/components/back-link";
import { AgentGuide } from "@/components/emanet-guide/agent-guide";
import { Column } from "@/components/parts";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { guidesFor } from "@/lib/i18n/guides";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getI18n();
  return { title: guidesFor(locale).agent.name };
}

/** Settings → Guides → How the agent works: agent.js, the dashboard, and access to databases and folders. */
export default function AgentGuidePage() {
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
  // The commands in the guide show this app's real address.
  const appUrl = (process.env.APP_URL || "https://backup.example.com").replace(/\/+$/, "");

  return (
    <>
      <PageHeader
        title={guidesFor(locale).agent.name}
        before={<BackLink href={`/${locale}/settings/guides`} label={t.common.back} />}
      />
      <AgentGuide appUrl={appUrl} locale={locale} />
    </>
  );
}
