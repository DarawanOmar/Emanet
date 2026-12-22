import { createHash, randomBytes } from "node:crypto";
import QRCode from "qrcode";
import { Prisma } from "@/lib/generated/prisma/client";
import { openSecret, sealSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import { base32Encode, newSecret, otpauthUri, verifyCode } from "@/lib/server/totp";

/**
 * Two-factor sign-in for the owner. Turning it on is two steps: a new secret
 * (shown as a QR code), then one code from the app to prove it was saved.
 * Only then is it in use, with ten one-time recovery codes for a lost phone.
 * Every code works once: the last accepted 30-second step is stored.
 */

const ISSUER = "Emanet";
const RECOVERY_COUNT = 10;

/** "k7mqp-x2rbt": 50 random bits, easy to read out and type. */
function recoveryCode() {
  const text = base32Encode(randomBytes(7)).slice(0, 10).toLowerCase();
  return `${text.slice(0, 5)}-${text.slice(5)}`;
}

const normalizeRecovery = (value: string) => value.toLowerCase().replace(/[\s-]/g, "");
const hashRecovery = (value: string) => createHash("sha256").update(normalizeRecovery(value)).digest("hex");

function freshRecoveryCodes() {
  const codes = Array.from({ length: RECOVERY_COUNT }, recoveryCode);
  return { codes, hashes: codes.map(hashRecovery) };
}

const hashesOf = (value: Prisma.JsonValue | null) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export async function twoFactorStatus(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true, recoveryCodes: true } });
  return {
    enabled: !!user?.totpEnabledAt,
    since: user?.totpEnabledAt ?? null,
    recoveryLeft: hashesOf(user?.recoveryCodes ?? null).length,
  };
}

/** Step 1: a new secret, not in use yet. Starting again replaces an unfinished one. */
export async function beginTwoFactor(userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { email: true, totpEnabledAt: true } });
  if (!user) return { ok: false as const, error: "notFound" as const };
  if (user.totpEnabledAt) return { ok: false as const, error: "twoFactorOn" as const };
  const secret = newSecret();
  await db.user.update({
    where: { id: userId },
    data: { totpSecretEnc: sealSecret(secret), totpLastStep: null, recoveryCodes: Prisma.DbNull },
  });
  const uri = otpauthUri(secret, user.email, ISSUER);
  const svg = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return {
    ok: true as const,
    secret,
    qr: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
  };
}

/** Step 2: a code from the app proves the secret was saved. Returns the recovery codes (shown once). */
export async function confirmTwoFactor(userId: string, code: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { totpSecretEnc: true, totpEnabledAt: true } });
  if (!user?.totpSecretEnc) return { ok: false as const, error: "notFound" as const };
  if (user.totpEnabledAt) return { ok: false as const, error: "twoFactorOn" as const };
  const step = verifyCode(openSecret(user.totpSecretEnc), code, null);
  if (step === null) return { ok: false as const, error: "wrongCode" as const };
  const { codes, hashes } = freshRecoveryCodes();
  const updated = await db.user.update({
    where: { id: userId },
    data: { totpEnabledAt: new Date(), totpLastStep: step, recoveryCodes: hashes, sessionVersion: { increment: 1 } },
    select: { sessionVersion: true },
  });
  return { ok: true as const, codes, sessionVersion: updated.sessionVersion };
}

export type SecondFactor = { ok: true; method: "code" | "recovery"; recoveryLeft: number } | { ok: false };

/**
 * Checks a sign-in code or a recovery code. A code is accepted once (its
 * step must be newer than the last one used); a recovery code is used up.
 * The account row is locked while this is decided, so two requests can't
 * both spend the same code.
 */
export async function checkSecondFactor(userId: string, input: string): Promise<SecondFactor> {
  const typed = input.trim();
  if (!typed || typed.length > 40) return { ok: false };
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { totpSecretEnc: true, totpEnabledAt: true, totpLastStep: true, recoveryCodes: true },
    });
    if (!user?.totpEnabledAt || !user.totpSecretEnc) return { ok: false } as const;
    const hashes = hashesOf(user.recoveryCodes);

    if (/^[\d\s]+$/.test(typed)) {
      const step = verifyCode(openSecret(user.totpSecretEnc), typed, user.totpLastStep);
      if (step === null) return { ok: false } as const;
      await tx.user.update({ where: { id: userId }, data: { totpLastStep: step } });
      return { ok: true, method: "code", recoveryLeft: hashes.length } as const;
    }

    const hash = hashRecovery(typed);
    if (normalizeRecovery(typed).length !== 10 || !hashes.includes(hash)) return { ok: false } as const;
    const left = hashes.filter((h) => h !== hash);
    await tx.user.update({ where: { id: userId }, data: { recoveryCodes: left } });
    return { ok: true, method: "recovery", recoveryLeft: left.length } as const;
  });
}

/** A new set of ten; the old ones stop working. */
export async function replaceRecoveryCodes(userId: string) {
  const { codes, hashes } = freshRecoveryCodes();
  await db.user.update({ where: { id: userId }, data: { recoveryCodes: hashes } });
  return codes;
}

export async function disableTwoFactor(userId: string) {
  await db.user.update({
    where: { id: userId },
    data: { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryCodes: Prisma.DbNull },
  });
}
