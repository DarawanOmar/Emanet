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
  return { title: t.auth.signInTitle };
}

export default async function LoginPage() {
  const { t } = await getI18n();
  return (
    <section className="animate-rise [animation-delay:60ms]">
      <h1 className="mb-6 text-[1.75rem] leading-tight font-semibold tracking-tight">
        {t.auth.signInTitle}
      </h1>
      <Suspense fallback={<FormSkeleton />}>
        <LoginGate />
      </Suspense>
    </section>
  );
}

/** Before the owner account exists there is nobody to sign in as: go to setup. */
async function LoginGate() {
  await connection();
  const { locale } = await getI18n();
  if (!(await hasOwner())) redirect(`/${locale}/setup`);
  return <AuthForm mode="login" />;
}

function FormSkeleton() {
  return (
    <div role="status" aria-busy className="space-y-4">
      <Skeleton className="h-[5.25rem] w-full" />
      <Skeleton className="h-[5.25rem] w-full" />
      <Skeleton className="mt-6 h-14 w-full !rounded-2xl" />
    </div>
  );
}
