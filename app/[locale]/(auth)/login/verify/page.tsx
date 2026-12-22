import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { TwoFactorForm } from "@/components/two-factor-form";
import { Skeleton } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { readPendingSignIn } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getI18n();
  return { title: t.auth.verifyTitle };
}

/** Sign-in, step two. Only reachable right after a correct password. */
export default async function VerifyPage() {
  const { t } = await getI18n();
  return (
    <section className="animate-rise [animation-delay:60ms]">
      <h1 className="mb-3 text-[1.75rem] leading-tight font-semibold tracking-tight">{t.auth.verifyTitle}</h1>
      <Suspense fallback={<Skeleton className="h-48 w-full !rounded-3xl" />}>
        <VerifyGate />
      </Suspense>
    </section>
  );
}

async function VerifyGate() {
  await connection();
  const { locale } = await getI18n();
  if (!(await readPendingSignIn())) redirect(`/${locale}/login`);
  return <TwoFactorForm />;
}
