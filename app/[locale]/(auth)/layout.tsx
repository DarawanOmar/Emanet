import { Suspense } from "react";
import { redirect } from "next/navigation";
import { BrandMark } from "@/components/brand";
import { getCurrentUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";

/** Someone already signed in has no business on the sign-in screen. */
async function RedirectIfSignedIn() {
  const { locale } = await getI18n();
  if (await getCurrentUser()) redirect(`/${locale}`);
  return null;
}

export default async function AuthLayout({ children }: LayoutProps<"/[locale]">) {
  const { t } = await getI18n();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pt-[calc(var(--safe-top)+2.5rem)] pb-[calc(var(--safe-bottom)+1.5rem)]">
      <Suspense fallback={null}>
        <RedirectIfSignedIn />
      </Suspense>
      <div className="mb-8 flex animate-rise items-center gap-3">
        <BrandMark size={48} />
        <div>
          <p className="text-lg leading-tight font-semibold">{t.common.appName}</p>
          <p className="text-sm text-ink-2">{t.common.tagline}</p>
        </div>
      </div>
      {children}
    </main>
  );
}
