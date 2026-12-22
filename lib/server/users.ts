import { db } from "@/lib/server/db";
import { hashPassword, verifyPassword } from "@/lib/server/password";

export const PASSWORD_MIN = 10;

/** True once the owner account exists (sign-up is then closed). */
export async function hasOwner(): Promise<boolean> {
  return (await db.user.count()) > 0;
}

/**
 * Creates the one owner account. Returns null if an account already exists.
 * Every owner gets the same id, so of two setup forms sent at once the
 * database accepts one: counting first can't tell, both would see none.
 */
export async function createOwner(input: { name: string; email: string; password: string }) {
  if (await hasOwner()) return null;
  const passwordHash = await hashPassword(input.password);
  try {
    return await db.user.create({
      data: { id: "owner", name: input.name, email: input.email, passwordHash },
      select: { id: true, name: true, email: true, sessionVersion: true },
    });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") return null; // the other form was first
    throw error;
  }
}

/** The account for these credentials, or null (same answer for a wrong email or password). */
export async function checkCredentials(email: string, password: string) {
  const user = await db.user.findUnique({ where: { email } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    sessionVersion: user.sessionVersion,
    twoFactor: !!user.totpEnabledAt,
  };
}

/** Is this the account's password? (For changes that ask for it again.) */
export async function passwordMatches(userId: string, password: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
  return !!user && (await verifyPassword(password, user.passwordHash));
}

/** A new password signs every session out; returns the new session version for this one. */
export async function changePassword(userId: string, password: string) {
  const updated = await db.user.update({
    where: { id: userId },
    data: { passwordHash: await hashPassword(password), sessionVersion: { increment: 1 } },
    select: { sessionVersion: true },
  });
  return updated.sessionVersion;
}
