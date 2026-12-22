import { Suspense, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Column } from "@/components/parts";
import { EmptyState, PageHeader, ScreenSkeleton } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";

/**
 * A screen whose list is still empty: its title and what will appear there.
 * Used until each section gets its real list (docs/plan.md, phases 1–4).
 */
export function SectionScreen({
  title,
  icon,
  emptyTitle,
  emptyBody,
  action,
}: {
  title: string;
  icon: LucideIcon;
  emptyTitle: string;
  emptyBody: string;
  action?: ReactNode;
}) {
  return (
    <Column>
      <Suspense fallback={<ScreenSkeleton />}>
        <Guarded>
          <PageHeader title={title} />
          <EmptyState icon={icon} title={emptyTitle} action={action}>
            {emptyBody}
          </EmptyState>
        </Guarded>
      </Suspense>
    </Column>
  );
}

/** Renders its children only for the signed-in owner. */
async function Guarded({ children }: { children: ReactNode }) {
  const { locale } = await getI18n();
  await requireUser(locale);
  return <>{children}</>;
}
