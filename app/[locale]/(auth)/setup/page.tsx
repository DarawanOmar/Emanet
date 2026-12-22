import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth-form";
import { Skeleton } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { hasOwner } from "@/lib/server/users";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.auth.setupTitle };
}

export default async function SetupPage() {
  const { t } = await getI18n();
  return (
    <section className="animate-rise [animation-delay:60ms]">
      <h1 className="text-[1.75rem] leading-tight font-semibold tracking-tight">
        {t.auth.setupTitle}
      </h1>
      <p className="mt-1.5 mb-6 text-ink-2">{t.auth.setupHint}</p>
      <Suspense fallback={<Skeleton className="h-80 w-full !rounded-3xl" />}>
        <SetupGate />
      </Suspense>
    </section>
  );
}

/** Only while no account exists; afterwards this page is gone (sign-in instead). */
async function SetupGate() {
  await connection();
  const { locale } = await getI18n();
  if (await hasOwner()) redirect(`/${locale}/login`);
  return <AuthForm mode="setup" />;
}
