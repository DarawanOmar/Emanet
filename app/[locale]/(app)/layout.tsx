import { Suspense } from "react";
import { connection } from "next/server";
import { AppNav } from "@/components/nav";
import { PushSync } from "@/components/push-card";
import { getPushPublicKey } from "@/lib/server/push";

/**
 * Every signed-in screen: tabs along the bottom on phones, a rail down the
 * side on wide screens (components/nav.tsx). Each page checks the session
 * itself, inside its own Suspense boundary (a layout can't guard its pages).
 */
export default function AppLayout({ children }: LayoutProps<"/[locale]">) {
  return (
    <div className="lg:ps-[var(--rail-w)]">
      <main className="w-full px-4 pt-[calc(var(--safe-top)+0.75rem)] pb-[calc(var(--tabbar-h)+var(--safe-bottom)+2rem)] sm:px-6 lg:px-8 lg:pt-[calc(var(--safe-top)+1.5rem)] lg:pb-10">
        {children}
      </main>
      {/* The active tab comes from the URL, known only at request time on dynamic routes. */}
      <Suspense fallback={null}>
        <AppNav />
      </Suspense>
      <Suspense fallback={null}>
        <PushSyncWhenSetUp />
      </Suspense>
    </div>
  );
}

/** The VAPID key is read when the page is requested (it's in .env, not baked in at build). */
async function PushSyncWhenSetUp() {
  await connection();
  const publicKey = getPushPublicKey();
  return publicKey ? <PushSync publicKey={publicKey} /> : null;
}
