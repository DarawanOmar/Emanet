/**
 * The agent ↔ app contract (`/api/agent/v1/*`), shared by both sides.
 * Types and constants only, no imports: the agent bundles this file too.
 * Change it only in ways old agents still understand.
 */

export const AGENT_API_PREFIX = "/api/agent/v1";

/** The agent checks in this often; the app calls it offline after ONLINE_WINDOW_MS (2 min). */
export const HEARTBEAT_MS = 30_000;
/** While a job runs, the agent reports at least this often, even with nothing new to say. */
export const JOB_KEEPALIVE_MS = 20_000;
/** A running job that hasn't reported for this long is out of touch; one the owner cancelled is closed then. */
export const JOB_STALE_MS = 3 * 60_000;
/**
 * Any other silent job is given up on after this long. Longer than the hour an
 * agent waits out an outage (agent/src/retry.ts), so a network cut doesn't
 * throw away a backup that took hours. An agent that restarted is noticed at
 * once, when it asks for work.
 */
export const JOB_GIVE_UP_MS = 75 * 60_000;

/** S3 multipart limits: parts of at least 5 MiB (except the last), at most 10 000 parts. */
export const MIN_PART_SIZE = 5 * 1024 * 1024;
export const MAX_PART_SIZE = 1024 * 1024 * 1024;
export const MAX_PARTS = 10_000;

/** The part size an agent uses for a file of `size` bytes: 16 MiB, larger for very big files. */
export function partSizeFor(size: number): number {
  const mib = 1024 * 1024;
  return Math.max(16 * mib, Math.ceil(size / 9_000 / mib) * mib);
}

/**
 * Encrypted backups (".enc"): a header, then the gzip stream cut into 1 MiB
 * segments, each sealed with AES-256-GCM and followed by its 16-byte tag.
 *
 *   "RBB1" | log2(N) | r | p | salt (16) | nonce prefix (7) | segment…
 *
 * Key: scrypt(passphrase, salt, N, r, p) → 32 bytes. Segment i's nonce is
 * nonce prefix | i (uint32, big-endian) | 1 on the last segment, else 0, so
 * a file cut short or put back together in another order fails to open.
 * Every segment is checked before its bytes are used. GCM's 64 GiB limit
 * applies per segment, not per file.
 */
export const ENC_MAGIC = "RBB1";
export const ENC_SEGMENT = 1024 * 1024;
export const ENC_TAG = 16;
export const ENC_SALT = 16;
export const ENC_NONCE_PREFIX = 7;
export const ENC_HEADER = 4 + 3 + ENC_SALT + ENC_NONCE_PREFIX;
export const ENC_SCRYPT = { logN: 15, r: 8, p: 1 } as const;

export type Stage = "PREPARE" | "CREATE" | "PROTECT" | "TRANSFER" | "VERIFY" | "RESTORE";
export type Level = "INFO" | "WARN" | "ERROR";

/** What the agent says about its machine (enroll and every heartbeat). */
export type AgentInfo = {
  hostname: string;
  os: string;
  arch: string;
  agentVersion: string;
  diskFreeBytes: number | null;
  /** Size of that disk. Agents before 0.8.0 don't send it. */
  diskTotalBytes?: number | null;
};

export type EnrollRequest = { token: string; info: AgentInfo };
export type EnrollResponse = { agentToken: string; server: { id: string; name: string } };

export type HeartbeatRequest = AgentInfo & { busy: boolean };
/**
 * `update`: a newer agent is available and automatic updates are on. The
 * agent downloads /agent.js when idle, checks it against `sha256`, test-runs
 * it, swaps it in and restarts (agents from 0.4.0 on).
 */
export type HeartbeatResponse = { ok: true; serverTime: string; update?: AgentUpdate };
export type AgentUpdate = { version: string; sha256: string };

/** "0.4.0" ≥ "0.3.12"? A build from source ("dev") counts as the newest. */
export function versionAtLeast(version: string | null | undefined, min: string) {
  if (!version) return false;
  if (version === "dev") return true;
  const parts = (v: string) => v.split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [a, b] = [parts(version), parts(min)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

export type BackupSource =
  | { type: "MYSQL"; host: string; port: number; user: string; password: string; database: string }
  | { type: "POSTGRES"; host: string; port: number; user: string; password: string; database: string }
  | { type: "DIRECTORY"; path: string; excludes: string[] };

/** Everything an agent needs to run a backup, handed over when it claims the job. */
export type BackupJobSpec = {
  id: string;
  kind: "BACKUP";
  attempt: number;
  policy: { id: string; name: string };
  source: BackupSource;
  /** gzip level 1–9 */
  compressionLevel: number;
  /** null: stored as plain gzip. */
  encryption: { passphrase: string } | null;
  /** Where the file goes, one after the other; each upload names its storage. Agents before 0.7.0 don't know it and upload once. */
  storages?: Array<{ id: string; name: string }>;
};

/** More than one storage per policy, and COPY jobs, need agents from this version on. */
export const COPY_MIN_AGENT = "0.7.0";

/** A backup that is in one storage, to be copied to another: downloaded, checked, and uploaded as it is. */
export type CopyJobSpec = {
  id: string;
  kind: "COPY";
  policy: { id: string; name: string };
  /** The name of the storage it comes from. */
  from: string;
  to: { id: string; name: string };
  artifact: RestoreJobSpec["artifact"] & { partSize: number; partMd5s: string[] };
  download: DownloadResponse;
};

/** A restore runs on agents from this version on; older ones refuse the job. */
export const RESTORE_MIN_AGENT = "0.3.0";

/** PostgreSQL backups and restores run on agents from this version on; the app never hands them to older ones. */
export const POSTGRES_MIN_AGENT = "0.5.0";

/** Backups to Google Drive upload in one resumable session, which agents know from this version on. Restores need nothing new. */
export const DRIVE_MIN_AGENT = "0.6.0";

/**
 * Where a restore writes. MYSQL / POSTGRES: a database on the server the
 * policy names (host and port), with the account to use. DIRECTORY: an
 * absolute path. For TEST, `database` / `path` is empty: the agent uses a
 * temporary one.
 */
export type RestoreTarget =
  | {
      type: "MYSQL";
      host: string;
      port: number;
      user: string;
      password: string;
      database: string;
      /** Sign in through the local socket, without a password (root on Debian/Ubuntu). */
      socket?: boolean;
    }
  | {
      type: "POSTGRES";
      host: string;
      port: number;
      user: string;
      password: string;
      database: string;
      /** Sign in through the local socket as the OS user of that name (postgres on Debian/Ubuntu), without a password. */
      socket?: boolean;
    }
  | { type: "DIRECTORY"; path: string };

/** Everything an agent needs to restore one backup. */
export type RestoreJobSpec = {
  id: string;
  kind: "RESTORE";
  policy: { id: string; name: string };
  /** NEW_TARGET: a new database / folder · OVERWRITE: replace the original after a safety copy · TEST: restore, check, remove. */
  mode: "NEW_TARGET" | "OVERWRITE" | "TEST";
  target: RestoreTarget;
  /** The backup file, and a presigned GET for it. Ask /jobs/:id/download for a fresh link. */
  artifact: { id: string; size: number; sha256: string; format: string; encrypted: boolean; createdAt: string };
  download: DownloadResponse;
  encryption: { passphrase: string } | null;
};

/** Policies for all databases of a server need agents from this version on. */
export const ALL_DATABASES_MIN_AGENT = "0.9.0";

/** Which databases are on the server? Each is then backed up by a BACKUP job of its own. `source.database` is empty. */
export type ListJobSpec = {
  id: string;
  kind: "LIST";
  policy: { id: string; name: string };
  source: Extract<BackupSource, { type: "MYSQL" | "POSTGRES" }>;
};

/** POST /jobs/:id/databases: all of them but the system's own. The app leaves out what the policy excludes. */
export type DatabasesRequest = { databases: string[] };

export type JobSpec = BackupJobSpec | RestoreJobSpec | CopyJobSpec | ListJobSpec;

export type ClaimResponse = { job: JobSpec | null };

/** POST /jobs/:id/download → a fresh presigned GET for the backup file of a restore or a copy. */
export type DownloadResponse = { url: string; expiresAt: string };

/** POST /jobs/:id/restored: the restore is done (and, for TEST, cleaned up). */
export type RestoredRequest = {
  /** The database or folder written to (TEST: the temporary one, now removed). */
  target: string;
  /** OVERWRITE: where the original was saved first. */
  safetyCopy: string | null;
  /** Tables (MySQL, PostgreSQL) or files (folder) restored. */
  items: number;
  /** Uncompressed bytes fed into mysql / psql / tar. */
  bytes: number;
  /** Short lines for the run's page, e.g. "12 tables, 3 views, 2 procedures". */
  details: string[];
};

export type LogLine = { level: Level; message: string; stage?: Stage };

export type EventsRequest = {
  stage?: Stage;
  bytesDone?: number;
  /** Unknown while the dump is still being written. */
  bytesTotal?: number | null;
  logs?: LogLine[];
};
/** `cancel`: the owner stopped the job; the agent stops and reports it with fail({ canceled: true }). */
export type EventsResponse = { cancel: boolean };

export type UploadRequest = {
  size: number;
  /** Of the whole file, hex. */
  sha256: string;
  partSize: number;
  /** Base64 MD5 of each part, in order. */
  partMd5s: string[];
  /** "sql.gz" (MySQL, PostgreSQL) | "tar.gz" (folder), plus ".enc" when encrypted */
  format: string;
  encrypted: boolean;
  /** One of the job's `storages`; left out: the first. */
  storageId?: string;
};
/**
 * Presigned PUT URLs, one per part. Each request must carry the part's
 * Content-MD5 header (it is signed), so storage rejects a corrupted part.
 * Asking again returns fresh URLs for the same upload.
 */
export type UploadResponse = {
  artifactId: string;
  objectKey: string;
  expiresAt: string;
  parts: Array<{ partNumber: number; url: string }>;
  /**
   * Google Drive: no parts, but one address the whole file is PUT to, a piece
   * after the other (Content-Range; 308 until the last one). Complete it with
   * an empty `parts`.
   */
  resumable?: { url: string };
};

export type CompleteRequest = {
  parts: Array<{ partNumber: number; etag: string }>;
  storageId?: string;
  /** Another storage follows: the job goes on, whether or not this upload is good. */
  more?: boolean;
};
export type CompleteResponse = { status: "VERIFIED"; checks: string[] };

export type FailRequest = {
  error: string;
  stage?: Stage;
  /** The owner stopped it (EventsResponse.cancel). */
  canceled?: boolean;
  /** false: trying again won't help (a missing folder, a wrong password…). */
  retryable?: boolean;
  /** A failed OVERWRITE restore whose original couldn't be put back: where the safety copy is. */
  safetyCopy?: string;
};

/** Every error reply: a short code for the agent, and a sentence for its log. */
export type ApiError = { error: string; message: string };
