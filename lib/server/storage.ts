import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { StorageConnection, StorageProvider } from "@/lib/generated/prisma/client";
import type { ErrorKey } from "@/lib/action-types";
import { openSecret, sealSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import { DriveError, driveTest, storedFiles } from "@/lib/server/drive";

export const PROVIDERS = ["B2", "S3", "R2", "GDRIVE", "OTHER"] as const satisfies readonly StorageProvider[];

export type StorageInput = {
  name: string;
  provider: StorageProvider;
  endpoint: string;
  region: string;
  /** GDRIVE: the folder's name; the keys are the OAuth client's ID and secret. */
  bucket: string;
  prefix: string;
  forcePathStyle: boolean;
  accessKeyId: string;
  /** Empty on edit: keep the saved one. */
  secretKey: string;
};

export type Invalid = { ok: false; error: ErrorKey; field?: string };

const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const CLIENT_ID = /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/;
const PREFIX = /^[A-Za-z0-9._\-/]*$/;

/** "backups" / "/backups/" / "" → "backups/" / "backups/" / "" */
export function normalizePrefix(value: string) {
  const trimmed = value.trim().replace(/^\/+/, "").replace(/\/{2,}/g, "/");
  return trimmed && !trimmed.endsWith("/") ? `${trimmed}/` : trimmed;
}

/** Checks and tidies the form; `editing` lets the secret stay empty (keep the saved one). */
export function checkStorage(raw: StorageInput, editing: boolean): { ok: true; data: StorageInput } | Invalid {
  const data: StorageInput = {
    ...raw,
    name: raw.name.trim(),
    endpoint: raw.endpoint.trim().replace(/\/+$/, ""),
    region: raw.region.trim(),
    bucket: raw.bucket.trim(),
    prefix: normalizePrefix(raw.prefix),
    accessKeyId: raw.accessKeyId.trim(),
    secretKey: raw.secretKey.trim(),
  };
  if (data.name.length < 2 || data.name.length > 60) return { ok: false, error: "nameShort", field: "name" };
  if (!PROVIDERS.includes(data.provider)) return { ok: false, error: "generic", field: "provider" };
  if (data.provider === "GDRIVE") {
    if (!data.bucket || data.bucket.length > 100 || /[\0-\x1f/\\]/.test(data.bucket)) return { ok: false, error: "folderInvalid", field: "bucket" };
    if (!CLIENT_ID.test(data.accessKeyId)) return { ok: false, error: "clientIdInvalid", field: "accessKeyId" };
    if ((!editing && !data.secretKey) || data.secretKey.length > 512) return { ok: false, error: "clientSecretRequired", field: "secretKey" };
    return { ok: true, data: { ...data, endpoint: "", region: "", prefix: "", forcePathStyle: false } };
  }
  let url: URL | null = null;
  try {
    url = new URL(data.endpoint);
  } catch {
    url = null;
  }
  // Plain http only for a server on this network (the local S3 container in development).
  const local = url && /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname);
  if (!url || !(url.protocol === "https:" || (url.protocol === "http:" && local)) || url.pathname !== "/") {
    return { ok: false, error: "endpointInvalid", field: "endpoint" };
  }
  if (!data.region || data.region.length > 64) return { ok: false, error: "regionRequired", field: "region" };
  if (!BUCKET.test(data.bucket)) return { ok: false, error: "bucketInvalid", field: "bucket" };
  if (!PREFIX.test(data.prefix) || data.prefix.length > 200) {
    return { ok: false, error: "prefixInvalid", field: "prefix" };
  }
  if (!data.accessKeyId || data.accessKeyId.length > 256) {
    return { ok: false, error: "keyRequired", field: "accessKeyId" };
  }
  if ((!editing && !data.secretKey) || data.secretKey.length > 512) {
    return { ok: false, error: "secretRequired", field: "secretKey" };
  }
  return { ok: true, data };
}

/** What the screens may see: never the secret. */
export const storagePublicSelect = {
  id: true,
  name: true,
  provider: true,
  endpoint: true,
  region: true,
  bucket: true,
  prefix: true,
  forcePathStyle: true,
  accessKeyId: true,
  driveEmail: true,
  status: true,
  lastCheckedAt: true,
  lastError: true,
  createdAt: true,
  _count: { select: { policies: true, secondPolicies: true } },
} as const;

export function listStorage() {
  return db.storageConnection.findMany({ select: storagePublicSelect, orderBy: { createdAt: "asc" } });
}

export type StorageRow = Awaited<ReturnType<typeof listStorage>>[number];

export function createStorage(data: StorageInput) {
  return db.storageConnection.create({
    data: {
      name: data.name,
      provider: data.provider,
      endpoint: data.endpoint,
      region: data.region,
      bucket: data.bucket,
      prefix: data.prefix,
      forcePathStyle: data.forcePathStyle,
      accessKeyId: data.accessKeyId,
      secretKeyEnc: sealSecret(data.secretKey),
    },
    select: { id: true, name: true },
  });
}

/**
 * Changing where or how to connect makes the last test result meaningless.
 * Backups stay readable: a bucket never becomes a Drive or the other way
 * round, and a Google client that made files isn't swapped for another,
 * which couldn't see them.
 */
export async function updateStorage(id: string, data: StorageInput): Promise<{ ok: true; id: string; name: string } | Invalid> {
  const before = await db.storageConnection.findUnique({ where: { id } });
  if (!before) return { ok: false, error: "notFound" };
  const drive = data.provider === "GDRIVE";
  if (drive !== (before.provider === "GDRIVE")) return { ok: false, error: "providerFixed", field: "provider" };
  const newClient = drive && data.accessKeyId !== before.accessKeyId;
  if (newClient && !data.secretKey) return { ok: false, error: "clientSecretRequired", field: "secretKey" };
  if (newClient && (await storedFiles(id)) > 0) return { ok: false, error: "clientInUse", field: "accessKeyId" };
  const storage = await db.storageConnection.update({
    where: { id },
    data: {
      name: data.name,
      provider: data.provider,
      endpoint: data.endpoint,
      region: data.region,
      bucket: data.bucket,
      prefix: data.prefix,
      forcePathStyle: data.forcePathStyle,
      accessKeyId: data.accessKeyId,
      ...(data.secretKey ? { secretKeyEnc: sealSecret(data.secretKey) } : {}),
      // Backups already made are found by their id, whatever folder they're in.
      ...(drive && data.bucket !== before.bucket ? { driveFolderId: null } : {}),
      ...(newClient ? { driveTokenEnc: null, driveFolderId: null, driveAccountId: null, driveEmail: null } : {}),
      status: "UNTESTED",
      lastError: null,
    },
    select: { id: true, name: true },
  });
  return { ok: true, ...storage };
}

/** Deleting is refused while a policy or a backup record still points at it. */
export async function deleteStorage(id: string): Promise<{ ok: true; name: string } | Invalid> {
  const storage = await db.storageConnection.findUnique({
    where: { id },
    select: { name: true, _count: { select: { policies: true, secondPolicies: true, artifacts: true } } },
  });
  if (!storage) return { ok: false, error: "notFound" };
  if (storage._count.policies + storage._count.secondPolicies > 0 || storage._count.artifacts > 0) {
    return { ok: false, error: "storageInUse" };
  }
  await db.storageConnection.delete({ where: { id } });
  return { ok: true, name: storage.name };
}

/**
 * Whether a provider's version ids can be used. Cloudflare R2 has no
 * versioning: it hands back a version id on every upload, yet refuses any
 * request that names one (HTTP 501 NotImplemented), so for R2 they're
 * neither kept nor sent.
 */
export function keepsVersions(provider: StorageProvider) {
  return provider !== "R2";
}

/**
 * An S3 client for a connection. Only the checksums S3 requires: newer SDKs
 * add CRC32 checksums to every upload by default, which B2 and other
 * S3-compatible services don't all accept. For a provider without
 * versioning, every request (presigned links included) goes out without its
 * VersionId, so no caller has to remember.
 *
 * Storage that stops answering fails after `timeoutMs` (the SDK itself would
 * wait forever), so it can't hold up the worker.
 */
export function clientFor(
  storage: Pick<
    StorageConnection,
    "provider" | "endpoint" | "region" | "forcePathStyle" | "accessKeyId" | "secretKeyEnc"
  >,
  { timeoutMs = 30_000 }: { timeoutMs?: number } = {},
) {
  const client = new S3Client({
    endpoint: storage.endpoint,
    region: storage.region,
    forcePathStyle: storage.forcePathStyle,
    credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: openSecret(storage.secretKeyEnc) },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 3,
    requestHandler: {
      connectionTimeout: Math.min(10_000, timeoutMs),
      requestTimeout: timeoutMs,
      socketTimeout: timeoutMs,
      // Without this the SDK only logs a warning and keeps waiting.
      throwOnRequestTimeout: true,
    },
  });
  if (!keepsVersions(storage.provider)) {
    client.middlewareStack.add(
      (next) => (args) => {
        const input = args.input as { VersionId?: string };
        if (input.VersionId === undefined) return next(args);
        return next({ ...args, input: { ...input, VersionId: undefined } as typeof args.input });
      },
      { step: "initialize", name: "dropVersionId" },
    );
  }
  return client;
}

export type TestResult = { ok: true } | { ok: false; step: "bucket" | "write" | "read" | "delete"; message: string };

/** An S3 error as one readable line: "NoSuchBucket: … (HTTP 404)". */
export function messageOf(error: unknown) {
  if (error instanceof DriveError) return `${error.name}: ${error.message}`.slice(0, 500);
  if (error && typeof error === "object") {
    const e = error as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
    const status = e.$metadata?.httpStatusCode ? ` (HTTP ${e.$metadata.httpStatusCode})` : "";
    // No connection on any of its addresses (IPv4 and IPv6): the reason is in the list, not in the message.
    if (error instanceof AggregateError && !e.message) {
      const reasons = error.errors.map((one) => (one instanceof Error ? one.message : String(one)));
      return `The storage couldn't be reached: ${[...new Set(reasons)].join(", ") || "no answer"}`.slice(0, 500);
    }
    return `${e.name ?? "Error"}: ${e.message || "no message"}${status}`.slice(0, 500);
  }
  return String(error).slice(0, 500);
}

/**
 * Storage says the object (or that version of it) isn't there. Anything else
 * (no access, no network, no such bucket) is a problem with the connection,
 * not the file. A HEAD's 404 doesn't say what is missing: ask `isGone`.
 */
export function isNotFound(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  if (e.name === "NoSuchBucket") return false;
  return (
    e.$metadata?.httpStatusCode === 404 || e.name === "NotFound" || e.name === "NoSuchKey" || e.name === "NoSuchVersion"
  );
}

/**
 * After a "not found": is the file gone from a bucket that is there? With a
 * mistyped or deleted bucket every file looks missing, so that throws instead.
 */
export async function isGone(s3: S3Client, bucket: string, error: unknown) {
  if (!isNotFound(error)) return false;
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (problem) {
    throw new Error(`The bucket ${bucket} can't be opened: ${messageOf(problem)}`);
  }
  return true;
}

/**
 * Proves the connection can do what backups need: reach the bucket, write a
 * small file under the prefix, read it back, and delete it (by version id
 * when the bucket keeps versions, so the test leaves nothing behind).
 * Saves the outcome on the connection.
 */
export async function testStorage(id: string): Promise<TestResult | null> {
  const storage = await db.storageConnection.findUnique({ where: { id } });
  if (!storage) return null;

  const drive = storage.provider === "GDRIVE";
  const s3 = drive ? null : clientFor(storage);
  const key = `${storage.prefix}.emanet/connection-test-${Date.now()}.txt`;
  const body = `Emanet connection test ${new Date().toISOString()}`;
  let result: TestResult = { ok: true };
  let step: "bucket" | "write" | "read" | "delete" = "bucket";

  try {
    if (!s3) {
      for await (const next of driveTest(storage, key.split("/").pop()!, body)) step = next;
    } else {
      await s3.send(new HeadBucketCommand({ Bucket: storage.bucket }));
      step = "write";
      const put = await s3.send(
        new PutObjectCommand({ Bucket: storage.bucket, Key: key, Body: body, ContentType: "text/plain" }),
      );
      step = "read";
      const got = await s3.send(new GetObjectCommand({ Bucket: storage.bucket, Key: key }));
      const text = await got.Body?.transformToString();
      if (text !== body) throw new Error("The file read back differs from the one written.");
      step = "delete";
      await s3.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: key, VersionId: put.VersionId }));
    }
  } catch (error) {
    result = { ok: false, step, message: messageOf(error) };
  } finally {
    s3?.destroy();
  }

  await db.storageConnection.update({
    where: { id },
    data: {
      status: result.ok ? "OK" : "FAILED",
      lastCheckedAt: new Date(),
      lastError: result.ok ? null : `${result.step}: ${result.message}`,
    },
  });
  return result;
}
