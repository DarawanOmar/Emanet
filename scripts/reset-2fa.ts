/**
 * Emergency: turns off two-factor sign-in, for when the phone and the
 * recovery codes are both lost. Needs a shell on the app's server, which is
 * the point: nobody can do this from the web.
 *
 *   pnpm reset-2fa              the owner account
 *   pnpm reset-2fa <email>      a given account
 *
 * Every session is signed out; sign in with the password, then turn it on
 * again under Settings.
 */
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import { disableTwoFactor } from "@/lib/server/two-factor";

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  const user = email
    ? await db.user.findUnique({ where: { email } })
    : await db.user.findFirst({ orderBy: { createdAt: "asc" } });
  if (!user) {
    console.error(email ? `No account with the email ${email}.` : "There is no account yet.");
    process.exitCode = 1;
    return;
  }
  if (!user.totpEnabledAt && !user.totpSecretEnc) {
    console.log(`Two-factor sign-in is already off for ${user.email}.`);
    return;
  }
  await disableTwoFactor(user.id);
  await db.user.update({ where: { id: user.id }, data: { sessionVersion: { increment: 1 } } });
  await audit({ actor: { type: "SYSTEM" }, action: "auth.2fa-reset", target: { type: "user", id: user.id, name: user.email } });
  console.log(`Two-factor sign-in is off for ${user.email}, and every session was signed out.`);
  console.log("Sign in with the password, then turn it on again under Settings.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
