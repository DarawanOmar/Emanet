import "server-only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clientIp, getCurrentUser } from "@/lib/auth";
import type { Actor } from "@/lib/server/audit";

/**
 * Every server action starts here: Server Actions are public endpoints, so
 * each one re-checks the session itself. Signed out → back to sign-in.
 */
export async function owner(): Promise<{ actor: Actor; ip: string | null; userId: string }> {
  const user = await getCurrentUser();
  if (!user) redirect("/");
  return { actor: { type: "USER", id: user.id, name: user.name }, ip: await clientIp(), userId: user.id };
}

/**
 * After a change: every screen reads fresh data on its next render, including
 * ones the browser prefetched earlier (one owner, a handful of screens).
 */
export function refreshAll() {
  revalidatePath("/", "layout");
}
