import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ArchiveRestore, ChevronRight, Compass, History, Settings, type LucideIcon } from "lucide-react";
import { Column } from "@/components/parts";
import { Card, PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.more.title };
}

/** Phones: the sections that don't fit in the tab bar. Wide screens have them in the rail. */
export default function MorePage() {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <More />
      </Suspense>
    </Column>
  );
}

async function More() {
  const { locale, t } = await getI18n();
  await requireUser(locale);
  const links: Array<{ href: string; label: string; icon: LucideIcon }> = [
    { href: `/${locale}/restore`, label: t.nav.restore, icon: ArchiveRestore },
    { href: `/${locale}/history`, label: t.nav.history, icon: History },
    { href: `/${locale}/settings`, label: t.nav.settings, icon: Settings },
    { href: `/${locale}/settings/emanet-guide`, label: t.settings.emanetGuide, icon: Compass },
  ];

  return (
    <>
      <PageHeader title={t.more.title} />
      <Card className="animate-rise !p-2">
        <ul>
          {links.map(({ href, label, icon: Icon }) => (
            <li key={href}>
              <Link
                href={href}
                className="press hover-surface flex min-h-14 items-center gap-3 rounded-2xl px-3"
              >
                <span className="grid size-10 place-items-center rounded-xl bg-surface-2 text-ink-2">
                  <Icon aria-hidden className="size-5" strokeWidth={1.75} />
                </span>
                <span className="flex-1 font-semibold">{label}</span>
                <ChevronRight aria-hidden className="size-5 text-ink-3 rtl:rotate-180" />
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
