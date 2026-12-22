import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Server } from "lucide-react";
import { BackLink } from "@/components/back-link";
import { GUIDES } from "@/components/guides";
import { BrandTile } from "@/components/guides/brand-tile";
import { Column, Pill } from "@/components/parts";
import { PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { fmt } from "@/lib/i18n/config";
import { GUIDE_IDS, guidesFor } from "@/lib/i18n/guides";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getI18n();
  return { title: guidesFor(locale).title };
}

/** Settings → Guides: how the agent works, then one card per storage provider the storage form offers. */
export default function GuidesPage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Guides />
      </Suspense>
    </Column>
  );
}

async function Guides() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const g = guidesFor(locale);

  return (
    <>
      <PageHeader title={g.title} before={<BackLink href={`/${locale}/settings`} label={t.common.back} />} />
      <div className="animate-rise">
        <Link
          href={`/${locale}/settings/guides/agent`}
          className="press hover-surface mb-8 flex items-start gap-3 rounded-3xl bg-surface p-5 shadow-card"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
            <Server aria-hidden className="size-5" strokeWidth={1.75} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-lg font-semibold">{g.agent.name}</span>
            <span className="block text-sm text-ink-2">{g.agent.summary}</span>
          </span>
          <ChevronRight aria-hidden className="mt-1 size-5 shrink-0 text-ink-3 rtl:rotate-180" />
        </Link>
        <p className="mb-5 max-w-2xl text-ink-2">{g.intro}</p>
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {GUIDE_IDS.map((id) => {
            const text = g.providers[id];
            const def = GUIDES[id];
            return (
              <li key={id}>
                <Link
                  href={`/${locale}/settings/guides/${id}`}
                  className="press hover-surface flex h-full flex-col gap-4 rounded-3xl bg-surface p-5 shadow-card"
                >
                  <span className="flex items-start gap-3">
                    <BrandTile brand={def.brand} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-semibold">{text.name}</span>
                      <span className="block text-sm text-ink-2">{text.summary}</span>
                    </span>
                    <ChevronRight aria-hidden className="mt-1 size-5 shrink-0 text-ink-3 rtl:rotate-180" />
                  </span>
                  <span className="mt-auto flex flex-wrap gap-1.5">
                    <Pill tone="pos">{text.free.amount}</Pill>
                    <Pill>
                      {g.cardLabel}: {text.free.card}
                    </Pill>
                    <Pill>{fmt(g.stepsCount, { n: def.steps.length + 1 })}</Pill>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
        <p className="mt-5 max-w-2xl text-sm text-ink-3">{g.drawnNote}</p>
      </div>
    </>
  );
}
