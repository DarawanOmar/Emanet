import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { GUIDES } from "@/components/guides";
import { BrandTile } from "@/components/guides/brand-tile";
import { GuideView } from "@/components/guides/guide-view";
import { Column } from "@/components/parts";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { GUIDE_IDS, guidesFor, isGuideId } from "@/lib/i18n/guides";
import { getI18n } from "@/lib/i18n/server";
import { redirectUri } from "@/lib/server/drive";

export function generateStaticParams() {
  return GUIDE_IDS.map((provider) => ({ provider }));
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/settings/guides/[provider]">): Promise<Metadata> {
  const { locale } = await getI18n();
  const { provider } = await params;
  const g = guidesFor(locale);
  return { title: isGuideId(provider) ? g.providers[provider].name : g.title };
}

export default function GuidePage({ params }: PageProps<"/[locale]/settings/guides/[provider]">) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Guide params={params} />
      </Suspense>
    </Column>
  );
}

async function Guide({ params }: Pick<PageProps<"/[locale]/settings/guides/[provider]">, "params">) {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const { provider } = await params;
  if (!isGuideId(provider)) notFound();
  const g = guidesFor(locale);

  return (
    <>
      <PageHeader
        title={g.providers[provider].name}
        before={
          <>
            <BackLink href={`/${locale}/settings/guides`} label={t.common.back} />
            <BrandTile brand={GUIDES[provider].brand} small />
          </>
        }
      />
      <GuideView id={provider} def={GUIDES[provider]} g={g} t={t} locale={locale} facts={{ redirectUri: redirectUri() }} />
    </>
  );
}
