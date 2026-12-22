import type { StorageConnection } from "@/lib/generated/prisma/client";
import { appUrl } from "@/lib/server/app-url";
import { openSecret, sealSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";

/**
 * Google Drive as backup storage. The owner makes an OAuth client in Google
 * Cloud and signs in once; the app keeps the refresh token (sealed) and asks
 * only for `drive.file`: the files it made itself, nothing else in the Drive.
 *
 * Agents never see a Google token. A backup goes up through a resumable
 * upload session, an address that can write that one file and nothing more;
 * a restore reads the file through the app (lib/server/file-links.ts),
 * because Drive has no download link that is safe to hand out.
 */

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 3;
/** An upload session lives a week; the agent asks again well before that. */
export const SESSION_SECONDS = 6 * 24 * 60 * 60;

/** Google's addresses; the tests put a stand-in here. */
const google = () => {
  const test = process.env.GOOGLE_TEST_URL;
  return {
    auth: test ? `${test}/auth` : "https://accounts.google.com/o/oauth2/v2/auth",
    token: test ? `${test}/token` : "https://oauth2.googleapis.com/token",
    api: test ?? "https://www.googleapis.com",
  };
};

export type DriveStorage = Pick<
  StorageConnection,
  "id" | "bucket" | "accessKeyId" | "secretKeyEnc" | "driveTokenEnc" | "driveFolderId" | "driveAccountId"
>;

export class DriveError extends Error {
  readonly name = "Google Drive";
  constructor(
    message: string,
    readonly status = 0,
    readonly reason = "",
  ) {
    super(message);
  }
}

const NOT_CONNECTED = "it isn't connected yet. Press Connect Google Drive on the Storage page.";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What Google answered, as an error that says what to do where we know. */
async function refusal(response: Response) {
  const text = await response.text().catch(() => "");
  let reason = "";
  let message = text.replace(/\s+/g, " ").slice(0, 300);
  try {
    const { error } = JSON.parse(text) as { error?: { message?: string; errors?: Array<{ reason?: string }> } };
    reason = error?.errors?.[0]?.reason ?? "";
    message = error?.message ?? message;
  } catch {
    // Not JSON: the text says what there is to say.
  }
  if (reason === "storageQuotaExceeded") {
    message = "the Drive is full. Free some space (Gmail and Google Photos share it), or keep fewer backups.";
  } else if (reason === "accessNotConfigured") {
    message = "the Google Drive API is switched off in this Google Cloud project. Turn it on, wait a minute and try again.";
  }
  return new DriveError(`${message || "no message"} (HTTP ${response.status})`, response.status, reason);
}

const passing = (error: DriveError) =>
  error.status === 429 || error.status >= 500 || /^(userRateLimitExceeded|rateLimitExceeded)$/.test(error.reason);

/** Network trouble as a DriveError, with the cause fetch() hides. */
function unreachable(error: unknown) {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  return new DriveError(`Google couldn't be reached: ${cause || (error instanceof Error ? error.message : String(error))}`);
}

// ─── Signing in ──────────────────────────────────────────────────────────────

/** Where Google sends the owner back to; typed into the OAuth client as is. */
export const redirectUri = () => `${appUrl()}/api/google/callback`;

/** Google's consent page for this connection. */
export function consentUrl(storage: Pick<StorageConnection, "accessKeyId">, state: string) {
  const query = new URLSearchParams({
    client_id: storage.accessKeyId,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPE,
    state,
    // A refresh token comes only with "offline", and again only when consent is asked again.
    access_type: "offline",
    prompt: "consent select_account",
  });
  return `${google().auth}?${query}`;
}

type TokenReply = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };

async function askForToken(fields: Record<string, string>): Promise<TokenReply> {
  for (let attempt = 1; ; attempt++) {
    let problem: DriveError;
    try {
      const response = await fetch(google().token, {
        method: "POST",
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const reply = (await response.json().catch(() => ({}))) as TokenReply;
      if (response.ok && reply.access_token) return reply;
      problem = new DriveError(
        reply.error === "invalid_grant"
          ? "Google no longer accepts this sign-in. Press Reconnect on the Storage page. If it happens every week, publish the app in Google Cloud: sign-ins of an app in Testing end after 7 days."
          : reply.error === "invalid_client"
            ? "Google doesn't accept the client ID and secret. Copy them again from Google Cloud."
            : `${reply.error_description ?? reply.error ?? "no message"} (HTTP ${response.status})`,
        response.status,
        reply.error,
      );
    } catch (error) {
      problem = unreachable(error);
    }
    if (attempt >= ATTEMPTS || !(passing(problem) || problem.status === 0)) throw problem;
    await pause(1000 * attempt);
  }
}

/** Access tokens last an hour: each process keeps the ones it has. */
const tokens = new Map<string, { value: string; until: number; from: string }>();

async function accessToken(storage: DriveStorage, fresh = false): Promise<string> {
  const from = storage.driveTokenEnc;
  if (!from) throw new DriveError(NOT_CONNECTED);
  const kept = tokens.get(storage.id);
  if (!fresh && kept && kept.from === from && kept.until > Date.now()) return kept.value;
  const reply = await askForToken({
    grant_type: "refresh_token",
    refresh_token: openSecret(from),
    client_id: storage.accessKeyId,
    client_secret: openSecret(storage.secretKeyEnc),
  });
  const value = reply.access_token!;
  tokens.set(storage.id, { value, from, until: Date.now() + ((reply.expires_in ?? 3600) - 120) * 1000 });
  return value;
}

type Ask = {
  method?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: string;
  /** Ends the request, instead of the usual time limit (long downloads). */
  signal?: AbortSignal;
};

/** One Drive API call. Passing trouble is tried again; an expired token is renewed once. */
async function call(storage: DriveStorage, path: string, ask: Ask = {}): Promise<Response> {
  const url = `${google().api}${path}?${new URLSearchParams(ask.query)}`;
  let renewed = false;
  for (let attempt = 1; ; attempt++) {
    const token = await accessToken(storage, renewed);
    let problem: DriveError;
    try {
      const response = await fetch(url, {
        method: ask.method ?? "GET",
        headers: { ...ask.headers, Authorization: `Bearer ${token}` },
        body: ask.body,
        signal: ask.signal ?? AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return response;
      problem = await refusal(response);
    } catch (error) {
      if (ask.signal?.aborted) throw error;
      problem = unreachable(error);
    }
    if (problem.status === 401 && !renewed) {
      renewed = true;
      attempt--;
      continue;
    }
    if (attempt >= ATTEMPTS || !(passing(problem) || problem.status === 0)) throw problem;
    await pause(1000 * attempt);
  }
}

const json = { "Content-Type": "application/json; charset=UTF-8" };

/** Whose Drive the sign-in opens. */
async function account(storage: DriveStorage) {
  const reply = await call(storage, "/drive/v3/about", { query: { fields: "user(permissionId,emailAddress)" } });
  const { user } = (await reply.json()) as { user?: { permissionId?: string; emailAddress?: string } };
  if (!user?.permissionId) throw new DriveError("Google didn't say whose Drive this is.");
  return { id: user.permissionId, email: user.emailAddress ?? "" };
}

/** The backups' folder, made (again) when it isn't there or is in the bin. */
async function folderOf(storage: DriveStorage): Promise<string> {
  if (storage.driveFolderId) {
    try {
      const reply = await call(storage, `/drive/v3/files/${storage.driveFolderId}`, { query: { fields: "id,trashed" } });
      const folder = (await reply.json()) as { id: string; trashed?: boolean };
      if (!folder.trashed) return folder.id;
    } catch (error) {
      if (!(error instanceof DriveError) || error.status !== 404) throw error;
    }
  }
  const reply = await call(storage, "/drive/v3/files", {
    method: "POST",
    query: { fields: "id" },
    headers: json,
    body: JSON.stringify({ name: storage.bucket, mimeType: "application/vnd.google-apps.folder" }),
  });
  const { id } = (await reply.json()) as { id: string };
  await db.storageConnection.update({ where: { id: storage.id }, data: { driveFolderId: id } });
  storage.driveFolderId = id;
  return id;
}

/**
 * Finishes the sign-in: swaps Google's code for tokens and keeps them. While
 * backups are stored in one account's Drive, another account is refused: from
 * there every one of them would look deleted.
 */
export async function connectDrive(
  storageId: string,
  code: string,
): Promise<{ ok: true; name: string } | { ok: false; error: "notFound" | "driveDenied" | "driveOtherAccount" | "driveFailed"; message?: string }> {
  const storage = await db.storageConnection.findUnique({ where: { id: storageId } });
  if (!storage || storage.provider !== "GDRIVE") return { ok: false, error: "notFound" };
  try {
    const reply = await askForToken({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      client_id: storage.accessKeyId,
      client_secret: openSecret(storage.secretKeyEnc),
    });
    // The consent page lets people leave the permission unticked.
    if (!reply.scope?.split(" ").includes(SCOPE)) return { ok: false, error: "driveDenied" };
    if (!reply.refresh_token) throw new DriveError("Google sent no lasting sign-in. Try again.");
    const signedIn = { ...storage, driveTokenEnc: sealSecret(reply.refresh_token) };
    const { id, email } = await account(signedIn);
    const moved = storage.driveAccountId !== null && storage.driveAccountId !== id;
    if (moved && (await storedFiles(storageId)) > 0) return { ok: false, error: "driveOtherAccount" };
    await db.storageConnection.update({
      where: { id: storageId },
      data: {
        driveTokenEnc: signedIn.driveTokenEnc,
        driveAccountId: id,
        driveEmail: email.slice(0, 190),
        ...(moved ? { driveFolderId: null } : {}),
      },
    });
    return { ok: true, name: storage.name };
  } catch (error) {
    return { ok: false, error: "driveFailed", message: error instanceof Error ? error.message : String(error) };
  }
}

/** Backups that are, or may be, in a storage. */
export function storedFiles(storageId: string) {
  return db.artifact.count({ where: { storageId, status: { in: ["UPLOADING", "VERIFIED", "MISSING"] } } });
}

// ─── Files ───────────────────────────────────────────────────────────────────

export type DriveFile = { size: number | null; sha256: string | null };

/**
 * A file's size and checksum, or null when it's gone (deleted, or in the
 * bin). "Not found" also means "not yours to see", so it only counts while
 * the sign-in still opens the Drive the backups were written to.
 */
export async function driveLook(storage: DriveStorage, fileId: string): Promise<DriveFile | null> {
  try {
    const reply = await call(storage, `/drive/v3/files/${fileId}`, { query: { fields: "size,sha256Checksum,trashed" } });
    const file = (await reply.json()) as { size?: string; sha256Checksum?: string; trashed?: boolean };
    if (file.trashed) return null;
    return { size: file.size === undefined ? null : Number(file.size), sha256: file.sha256Checksum ?? null };
  } catch (error) {
    if (!(error instanceof DriveError) || error.status !== 404) throw error;
    const { id } = await account(storage);
    if (id !== storage.driveAccountId) throw new DriveError("the sign-in opens another account's Drive. Press Reconnect on the Storage page.");
    return null;
  }
}

/** Deletes a file for good (not into the bin, where it would still take space). One already gone is fine. */
export async function driveRemove(storage: DriveStorage, fileId: string) {
  try {
    await call(storage, `/drive/v3/files/${fileId}`, { method: "DELETE" });
  } catch (error) {
    if (!(error instanceof DriveError) || error.status !== 404) throw error;
    await driveLook(storage, fileId); // throws when it's the sign-in that is wrong, not the file
  }
}

/** An id for a file that is still to come: known before the upload, so a lost answer can't lose the file. */
export async function newFileId(storage: DriveStorage) {
  const reply = await call(storage, "/drive/v3/files/generateIds", { query: { count: "1", space: "drive", type: "files" } });
  const { ids } = (await reply.json()) as { ids?: string[] };
  if (!ids?.[0]) throw new DriveError("Google sent no file id.");
  return ids[0];
}

/** Opens an upload session for a file of this size. Its address needs no sign-in, and can only write this file. */
export async function openSession(storage: DriveStorage, file: { id: string; name: string; size: number; jobId?: string }) {
  const reply = await call(storage, "/upload/drive/v3/files", {
    method: "POST",
    query: { uploadType: "resumable", fields: "id" },
    headers: { ...json, "X-Upload-Content-Type": "application/octet-stream", "X-Upload-Content-Length": String(file.size) },
    body: JSON.stringify({
      id: file.id,
      name: file.name,
      parents: [await folderOf(storage)],
      ...(file.jobId ? { appProperties: { emanetJob: file.jobId } } : {}),
    }),
  });
  const url = reply.headers.get("location");
  if (!url) throw new DriveError("Google opened no upload session.");
  return url;
}

/** Whether a session can still be used (or has finished its file). Google forgets them after a week. */
export async function sessionAlive(url: string, size: number) {
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Range": `bytes */${size}` },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((error) => {
    throw unreachable(error);
  });
  await response.body?.cancel();
  if (response.status >= 500 || response.status === 429) throw new DriveError(`Google answered HTTP ${response.status}`, response.status);
  return response.status === 308 || response.ok;
}

/** Ends a session, so nothing more is written through it. Best effort: it runs out by itself. */
export async function closeSession(url: string) {
  await fetch(url, { method: "DELETE", signal: AbortSignal.timeout(TIMEOUT_MS) })
    .then((response) => response.body?.cancel())
    .catch(() => undefined);
}

/** The file's bytes, or the part `range` ("bytes=100-") asks for. */
export async function driveDownload(storage: DriveStorage, fileId: string, range: string | null, signal: AbortSignal) {
  const ask = (query: Record<string, string>) =>
    call(storage, `/drive/v3/files/${fileId}`, {
      query: { alt: "media", ...query },
      headers: { "Accept-Encoding": "identity", ...(range ? { Range: range } : {}) },
      signal,
    });
  try {
    return await ask({});
  } catch (error) {
    // Google took something in the backup for a virus. It's the owner's own file, and may be the only copy.
    if (error instanceof DriveError && error.reason === "cannotDownloadAbusiveFile") return ask({ acknowledgeAbuse: "true" });
    throw error;
  }
}

/** The connection test: the account and folder, then a small file written, read back and deleted. */
export async function* driveTest(storage: DriveStorage, name: string, body: string): AsyncGenerator<"write" | "read" | "delete"> {
  const { id } = await account(storage);
  if (id !== storage.driveAccountId) throw new DriveError("the sign-in opens another account's Drive. Press Reconnect on the Storage page.");
  await folderOf(storage);
  yield "write";
  const fileId = await newFileId(storage);
  const session = await openSession(storage, { id: fileId, name, size: Buffer.byteLength(body) });
  const put = await fetch(session, { method: "PUT", body, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch((error) => {
    throw unreachable(error);
  });
  if (!put.ok) throw await refusal(put);
  yield "read";
  const got = await driveDownload(storage, fileId, null, AbortSignal.timeout(TIMEOUT_MS));
  if ((await got.text()) !== body) throw new DriveError("the file read back differs from the one written.");
  yield "delete";
  await driveRemove(storage, fileId);
}
