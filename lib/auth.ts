import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/server/db";
import { readSession } from "@/lib/session";

export type CurrentUser = { id: string; name: string; email: string };

/**
 * The signed-in owner, or null. Read fresh on every request (one row, one
 * user): a password change bumps sessionVersion and signs every other
 * session out at once.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await readSession();
  if (!session) return null;
  const user = await db.user.findUnique({
    where: { id: session.userId },
    select: { id: true, name: true, email: true, sessionVersion: true },
  });
  if (!user || user.sessionVersion !== session.version) return null;
  return { id: user.id, name: user.name, email: user.email };
});

/** For pages: signed-out visitors go to the sign-in screen. */
export async function requireUser(locale: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/${locale}/login`);
  return user;
}

/** The caller's address, for the audit log and the sign-in limiter. */
export async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}
