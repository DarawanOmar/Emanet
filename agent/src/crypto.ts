import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import { open } from "node:fs/promises";
import { Transform, type TransformCallback } from "node:stream";
import {
  ENC_HEADER,
  ENC_MAGIC,
  ENC_NONCE_PREFIX,
  ENC_SALT,
  ENC_SCRYPT,
  ENC_SEGMENT,
  ENC_TAG,
} from "../../lib/agent-protocol";

/**
 * The RBB1 format (lib/agent-protocol.ts): AES-256-GCM over 1 MiB segments,
 * key from the policy passphrase with scrypt. Every segment is
 * authenticated, and the nonce marks the last one, so a file that was cut
 * short, reordered or altered fails to open instead of opening wrongly.
 */

function deriveKey(passphrase: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  if (logN < 10 || logN > 22 || r < 1 || r > 32 || p < 1 || p > 16) {
    return Promise.reject(new Error("This file's key settings are out of range; it may be damaged."));
  }
  const N = 2 ** logN;
  return new Promise((resolve, reject) =>
    scrypt(passphrase.normalize("NFC"), salt, 32, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}

function nonceFor(prefix: Buffer, index: number, last: boolean) {
  if (index > 0xffffffff) throw new Error("The file is too large for one passphrase segment counter.");
  const nonce = Buffer.alloc(12);
  prefix.copy(nonce, 0);
  nonce.writeUInt32BE(index, ENC_NONCE_PREFIX);
  nonce[11] = last ? 1 : 0;
  return nonce;
}

/** Collects chunks and hands them out in fixed-size pieces. */
class Chunker {
  private parts: Buffer[] = [];
  length = 0;

  push(chunk: Buffer) {
    this.parts.push(chunk);
    this.length += chunk.length;
  }

  take(size: number): Buffer {
    const all = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts, this.length);
    const piece = all.subarray(0, size);
    const rest = all.subarray(size);
    this.parts = rest.length ? [rest] : [];
    this.length = rest.length;
    return piece;
  }

  rest(): Buffer {
    return this.take(this.length);
  }
}

/** A stream that encrypts what passes through it. Derives the key first (about 0.1 s). */
export async function createEncryptor(passphrase: string): Promise<Transform> {
  const { logN, r, p } = ENC_SCRYPT;
  const salt = randomBytes(ENC_SALT);
  const prefix = randomBytes(ENC_NONCE_PREFIX);
  const key = await deriveKey(passphrase, salt, logN, r, p);
  const header = Buffer.concat([Buffer.from(ENC_MAGIC, "ascii"), Buffer.from([logN, r, p]), salt, prefix]);
  const pending = new Chunker();
  let index = 0;
  let started = false;

  const seal = (plain: Buffer, last: boolean) => {
    const cipher = createCipheriv("aes-256-gcm", key, nonceFor(prefix, index++, last));
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  };

  return new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      if (!started) {
        this.push(header);
        started = true;
      }
      pending.push(chunk);
      // Keep at least one byte back: only flush() knows which segment is the last.
      while (pending.length > ENC_SEGMENT) this.push(seal(pending.take(ENC_SEGMENT), false));
      callback();
    },
    flush(callback: TransformCallback) {
      if (!started) this.push(header);
      this.push(seal(pending.rest(), true));
      callback();
    },
  });
}

/** A stream that decrypts an RBB1 file; it errors on a wrong passphrase or any damage. */
export function createDecryptor(passphrase: string): Transform {
  const pending = new Chunker();
  const sealed = ENC_SEGMENT + ENC_TAG;
  let key: Buffer | null = null;
  let prefix: Buffer | null = null;
  let index = 0;

  const open = (segment: Buffer, last: boolean) => {
    if (segment.length < ENC_TAG) throw new Error("The file is cut short.");
    const decipher = createDecipheriv("aes-256-gcm", key!, nonceFor(prefix!, index++, last));
    decipher.setAuthTag(segment.subarray(segment.length - ENC_TAG));
    try {
      return Buffer.concat([decipher.update(segment.subarray(0, segment.length - ENC_TAG)), decipher.final()]);
    } catch {
      throw new Error(
        index === 1
          ? "Wrong passphrase, or this file isn't from this policy."
          : "The file is damaged or incomplete (a segment failed its check).",
      );
    }
  };

  return new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      pending.push(chunk);
      const work = async () => {
        if (!key) {
          if (pending.length < ENC_HEADER) return;
          const header = pending.take(ENC_HEADER);
          if (header.subarray(0, 4).toString("ascii") !== ENC_MAGIC) {
            throw new Error("Not an encrypted Emanet backup (the file doesn't start with RBB1).");
          }
          const salt = header.subarray(7, 7 + ENC_SALT);
          prefix = Buffer.from(header.subarray(7 + ENC_SALT, ENC_HEADER));
          key = await deriveKey(passphrase, salt, header[4], header[5], header[6]);
        }
        while (pending.length > sealed) this.push(open(pending.take(sealed), false));
      };
      work().then(() => callback(), callback);
    },
    flush(callback: TransformCallback) {
      try {
        if (!key) throw new Error("The file is cut short (no complete header).");
        this.push(open(pending.rest(), true));
        callback();
      } catch (error) {
        callback(error as Error);
      }
    },
  });
}

/**
 * Opens just the first segment of an encrypted backup: a wrong passphrase
 * shows up here, before a restore touches anything (the SHA-256 check has
 * already shown the file is the one that was uploaded).
 */
export async function checkPassphrase(file: string, size: number, passphrase: string) {
  const handle = await open(file, "r");
  try {
    if (size < ENC_HEADER + ENC_TAG) throw new Error("The file is cut short.");
    const header = Buffer.alloc(ENC_HEADER);
    await handle.read(header, 0, ENC_HEADER, 0);
    if (header.subarray(0, 4).toString("ascii") !== ENC_MAGIC) {
      throw new Error("Not an encrypted Emanet backup (the file doesn't start with RBB1).");
    }
    const salt = header.subarray(7, 7 + ENC_SALT);
    const prefix = Buffer.from(header.subarray(7 + ENC_SALT, ENC_HEADER));
    const key = await deriveKey(passphrase, salt, header[4], header[5], header[6]);
    const length = Math.min(ENC_SEGMENT + ENC_TAG, size - ENC_HEADER);
    const segment = Buffer.alloc(length);
    await handle.read(segment, 0, length, ENC_HEADER);
    // The only segment is also the last one.
    const last = size - ENC_HEADER <= ENC_SEGMENT + ENC_TAG;
    const decipher = createDecipheriv("aes-256-gcm", key, nonceFor(prefix, 0, last));
    decipher.setAuthTag(segment.subarray(length - ENC_TAG));
    try {
      decipher.update(segment.subarray(0, length - ENC_TAG));
      decipher.final();
    } catch {
      throw new Error("Wrong passphrase, or this file isn't from this policy.");
    }
  } finally {
    await handle.close();
  }
}
