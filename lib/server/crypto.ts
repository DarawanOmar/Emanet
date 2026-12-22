import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Secrets at rest (storage secret keys, MySQL passwords, backup passphrases)
 * are sealed with AES-256-GCM under APP_ENCRYPTION_KEY. Losing that key means
 * those secrets have to be typed in again; it never touches the backups
 * themselves, which are encrypted with each policy's own passphrase.
 */

const VERSION = "v1";

function key(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY;
  const value = raw ? Buffer.from(raw, "base64") : null;
  if (!value || value.length !== 32) {
    throw new Error("APP_ENCRYPTION_KEY must be 32 random bytes, base64 (see .env.example).");
  }
  return value;
}

/** "v1:<base64 iv | tag | ciphertext>" */
export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")}`;
}

export function openSecret(sealed: string): string {
  const [version, payload] = sealed.split(":");
  if (version !== VERSION || !payload) throw new Error("Unknown secret format.");
  const raw = Buffer.from(payload, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** A random token for URLs and headers (enrollment and agent tokens). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
