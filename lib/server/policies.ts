import { randomBytes } from "node:crypto";
import type { RetentionMode, SourceType, StorageConnection, TestFrequency } from "@/lib/generated/prisma/client";
import { checkSchedule, nextRuns, type Frequency } from "@/lib/schedule";
import { TIER_DEFAULTS } from "@/lib/retention";
import { nextTestAfter } from "@/lib/server/auto-test";
import { backupCounts } from "@/lib/server/backup-count";
import { MAX_EXCLUDES, usableName } from "@/lib/databases";
import { MAX_STORAGES } from "@/lib/storages";
import { excludesOf } from "@/lib/server/batches";
import { savedSource } from "@/lib/server/source";
import { openSecret, sealSecret } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import type { Invalid } from "@/lib/server/storage";

export const SOURCE_TYPES = ["MYSQL", "POSTGRES", "DIRECTORY"] as const satisfies readonly SourceType[];
/** The sources that are a database (host, port, user, password, name). */
export const isDatabase = (type: SourceType) => type !== "DIRECTORY";
export const DEFAULT_PORT: Record<Exclude<SourceType, "DIRECTORY">, number> = { MYSQL: 3306, POSTGRES: 5432 };
export const RETENTION_MODES = ["DAYS", "COUNT", "LATEST", "TIERED"] as const satisfies readonly RetentionMode[];
export const TEST_FREQUENCIES = ["OFF", "WEEKLY", "MONTHLY"] as const satisfies readonly TestFrequency[];
export const COMPRESSION_LEVELS = [1, 6, 9] as const;
export const RETENTION_LIMITS = { DAYS: [1, 3650], COUNT: [1, 1000] } as const;
const TIER_LIMITS = { keepDaily: [1, 366], keepWeekly: [0, 260], keepMonthly: [0, 120] } as const;

/** What the policy form sends. Strings where the form has text fields. */
export type PolicyInput = {
  name: string;
  serverId: string;
  storageId: string;
  /** Every backup is kept in these too, in this order. */
  extraStorageIds: string[];
  sourceType: SourceType;
  dbHost: string;
  dbPort: string;
  dbUser: string;
  /** Empty on edit: keep the saved one. */
  dbPassword: string;
  dbName: string;
  /** Every database on the server, those made later too; dbName isn't used then. */
  allDatabases: boolean;
  /** Names or patterns (test_*) to leave out, one per line. */
  dbExcludes: string;
  sourcePath: string;
  /** One glob pattern per line. */
  excludes: string;
  frequency: Frequency;
  time: string;
  weekday: number;
  monthDay: number;
  cron: string;
  timezone: string;
  compressionLevel: number;
  encrypt: boolean;
  retentionMode: RetentionMode;
  retentionValue: number;
  /** TIERED only. */
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  autoClean: boolean;
  testEvery: TestFrequency;
  /** The account for test restores; empty: the one above. */
  testDbUser: string;
  /** Empty on edit: keep the saved one, unless the user changed. */
  testDbPassword: string;
};

type Checked = Omit<PolicyInput, "dbPort" | "excludes" | "dbExcludes"> & {
  dbPort: number;
  dbExcludes: string[];
  excludes: string[];
  cron: string;
};

const HOST = /^[A-Za-z0-9.\-:[\]]{1,255}$/;
/** MySQL: up to 64 characters. PostgreSQL: up to 63, and no $ (the agent quotes every name). */
export const DB_NAME: Record<Exclude<SourceType, "DIRECTORY">, RegExp> = {
  MYSQL: /^[A-Za-z0-9_$-]{1,64}$/,
  POSTGRES: /^[A-Za-z0-9_-]{1,63}$/,
};

export function checkPolicy(raw: PolicyInput): { ok: true; data: Checked } | Invalid {
  const name = raw.name.trim();
  if (name.length < 2 || name.length > 60) return { ok: false, error: "nameShort", field: "name" };
  if (!raw.serverId) return { ok: false, error: "serverRequired", field: "serverId" };
  if (!raw.storageId) return { ok: false, error: "storageRequired", field: "storageId" };
  const extraStorageIds = Array.isArray(raw.extraStorageIds) ? raw.extraStorageIds.filter(Boolean) : [];
  if (extraStorageIds.length >= MAX_STORAGES) return { ok: false, error: "generic", field: "storageId" };
  const twice = extraStorageIds.findIndex((id, index) => id === raw.storageId || extraStorageIds.indexOf(id) !== index);
  if (twice >= 0) return { ok: false, error: "sameStorage", field: `extraStorageIds.${twice}` };
  if (!SOURCE_TYPES.includes(raw.sourceType)) return { ok: false, error: "generic", field: "sourceType" };

  const database = raw.sourceType === "DIRECTORY" ? null : raw.sourceType;
  const dbHost = raw.dbHost.trim() || "127.0.0.1";
  const dbPort = Number(raw.dbPort || (database ? DEFAULT_PORT[database] : 0));
  const dbUser = raw.dbUser.trim();
  const dbName = raw.dbName.trim();
  const sourcePath = raw.sourcePath.trim().replace(/\/+$/, "");
  const lines = (text: string) =>
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  const excludes = lines(raw.excludes);
  const allDatabases = database !== null && raw.allDatabases === true;
  const dbExcludes = allDatabases ? [...new Set(lines(raw.dbExcludes))] : [];

  if (database) {
    if (!HOST.test(dbHost)) return { ok: false, error: "hostInvalid", field: "dbHost" };
    if (!Number.isInteger(dbPort) || dbPort < 1 || dbPort > 65535) {
      return { ok: false, error: "portInvalid", field: "dbPort" };
    }
    if (!dbUser || dbUser.length > 80) return { ok: false, error: "dbUserRequired", field: "dbUser" };
    if (raw.dbPassword.length > 200) return { ok: false, error: "generic", field: "dbPassword" };
    if (allDatabases) {
      if (dbExcludes.length > MAX_EXCLUDES || dbExcludes.some((line) => line.length > 64)) {
        return { ok: false, error: "dbExcludesInvalid", field: "dbExcludes" };
      }
    } else if (!DB_NAME[database].test(dbName)) return { ok: false, error: "dbNameInvalid", field: "dbName" };
  } else {
    const segments = sourcePath.split("/");
    if (!sourcePath.startsWith("/") || sourcePath.length < 2 || sourcePath.length > 1024 || segments.includes("..")) {
      return { ok: false, error: "pathInvalid", field: "sourcePath" };
    }
    if (excludes.length > 100 || excludes.some((line) => line.length > 200 || line.includes("\0"))) {
      return { ok: false, error: "excludesInvalid", field: "excludes" };
    }
  }

  const schedule = checkSchedule(raw, raw.timezone);
  if (!schedule.ok) {
    const field = schedule.error === "timezoneInvalid" ? "timezone" : raw.frequency === "CUSTOM" ? "cron" : "time";
    return { ok: false, error: schedule.error, field };
  }

  if (!(COMPRESSION_LEVELS as readonly number[]).includes(raw.compressionLevel)) {
    return { ok: false, error: "generic", field: "compressionLevel" };
  }
  if (!RETENTION_MODES.includes(raw.retentionMode)) return { ok: false, error: "generic", field: "retentionMode" };
  let retentionValue = 1;
  const tiers: Record<keyof typeof TIER_LIMITS, number> = { ...TIER_DEFAULTS };
  for (const field of ["keepDaily", "keepWeekly", "keepMonthly"] as const) {
    const [min, max] = TIER_LIMITS[field];
    const value = Number(raw[field]);
    if (Number.isInteger(value) && value >= min && value <= max) tiers[field] = value;
    // Not shown under another rule, so nothing to correct there.
    else if (raw.retentionMode === "TIERED") return { ok: false, error: "retentionInvalid", field };
  }
  if (raw.retentionMode === "DAYS" || raw.retentionMode === "COUNT") {
    const [min, max] = RETENTION_LIMITS[raw.retentionMode];
    retentionValue = Number(raw.retentionValue);
    if (!Number.isInteger(retentionValue) || retentionValue < min || retentionValue > max) {
      return { ok: false, error: "retentionInvalid", field: "retentionValue" };
    }
  }

  if (!TEST_FREQUENCIES.includes(raw.testEvery)) return { ok: false, error: "generic", field: "testEvery" };
  const testDbUser = database ? raw.testDbUser.trim() : "";
  if (testDbUser.length > 80) return { ok: false, error: "dbUserRequired", field: "testDbUser" };
  if (raw.testDbPassword.length > 200) return { ok: false, error: "generic", field: "testDbPassword" };

  return {
    ok: true,
    data: {
      ...raw,
      extraStorageIds,
      testDbUser,
      name,
      dbHost,
      dbPort,
      dbUser,
      dbName: allDatabases ? "" : dbName,
      allDatabases,
      dbExcludes,
      sourcePath,
      excludes,
      cron: schedule.cron,
      retentionValue,
      ...tiers,
    },
  };
}

/**
 * A backup passphrase: 24 characters in six groups (120 random bits), from an
 * alphabet without look-alikes (Crockford base32), easy to copy and type.
 */
export function generatePassphrase() {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const bytes = randomBytes(24);
  const chars = Array.from(bytes, (b) => alphabet[b & 31]);
  return Array.from({ length: 6 }, (_, i) => chars.slice(i * 4, i * 4 + 4).join("")).join("-");
}

const extraStorages = (data: Checked) => data.extraStorageIds.map((storageId, index) => ({ storageId, position: index + 1 }));

function fields(data: Checked) {
  const database = isDatabase(data.sourceType);
  return {
    name: data.name,
    serverId: data.serverId,
    storageId: data.storageId,
    sourceType: data.sourceType,
    dbHost: database ? data.dbHost : null,
    dbPort: database ? data.dbPort : null,
    dbUser: database ? data.dbUser : null,
    dbName: database && !data.allDatabases ? data.dbName : null,
    allDatabases: data.allDatabases,
    dbExcludes: data.dbExcludes,
    sourcePath: database ? null : data.sourcePath,
    excludes: database ? undefined : data.excludes,
    frequency: data.frequency,
    scheduleTime: data.time,
    weekday: data.frequency === "WEEKLY" ? data.weekday : null,
    monthDay: data.frequency === "MONTHLY" ? data.monthDay : null,
    cron: data.cron,
    timezone: data.timezone,
    compressionLevel: data.compressionLevel,
    encrypt: data.encrypt,
    retentionMode: data.retentionMode,
    retentionValue: data.retentionValue,
    keepDaily: data.keepDaily,
    keepWeekly: data.keepWeekly,
    keepMonthly: data.keepMonthly,
    autoClean: data.autoClean,
    testEvery: data.testEvery,
    testDbUser: data.testDbUser || null,
  };
}

type Place = Pick<StorageConnection, "provider" | "endpoint" | "bucket" | "driveAccountId">;
/** Two connections to one bucket (or one Drive folder): an extra copy there would be lost together with the first. */
function samePlace(a: Place, b: Place) {
  if (a.provider === "GDRIVE" || b.provider === "GDRIVE") {
    return a.provider === b.provider && !!a.driveAccountId && a.driveAccountId === b.driveAccountId && a.bucket === b.bucket;
  }
  const host = (place: Place) => place.endpoint.toLowerCase().replace(/\/+$/, "");
  return host(a) === host(b) && a.bucket === b.bucket;
}

async function targetsExist({ serverId, storageId, extraStorageIds }: Checked): Promise<Invalid | null> {
  const ids = [storageId, ...extraStorageIds];
  const [server, rows] = await Promise.all([
    db.server.count({ where: { id: serverId } }),
    db.storageConnection.findMany({ where: { id: { in: ids } } }),
  ]);
  if (!server) return { ok: false, error: "serverRequired", field: "serverId" };
  const chosen: Place[] = [];
  for (const [index, id] of ids.entries()) {
    const field = index === 0 ? "storageId" : `extraStorageIds.${index - 1}`;
    const storage = rows.find((row) => row.id === id);
    if (!storage) return { ok: false, error: "storageRequired", field };
    if (chosen.some((other) => samePlace(other, storage))) return { ok: false, error: "sameStorage", field };
    chosen.push(storage);
  }
  return null;
}

/** A new schedule, or one that was paused, isn't late for runs it never had. */
const watchFromNow = () => ({ watchedSince: new Date(), overdueNotifiedAt: null });

const nextRunOf = (cron: string, timezone: string) => nextRuns(cron, timezone, 1)[0] ?? null;

/** Returns the new passphrase (once, never again) when the policy encrypts. */
export async function createPolicy(data: Checked) {
  const missing = await targetsExist(data);
  if (missing) return missing;
  const passphrase = data.encrypt ? generatePassphrase() : null;
  const policy = await db.backupPolicy.create({
    data: {
      ...fields(data),
      extraStorages: { create: extraStorages(data) },
      dbPasswordEnc: isDatabase(data.sourceType) && data.dbPassword ? sealSecret(data.dbPassword) : null,
      passphraseEnc: passphrase ? sealSecret(passphrase) : null,
      testDbPasswordEnc: data.testDbUser && data.testDbPassword ? sealSecret(data.testDbPassword) : null,
      nextTestAt: nextTestAfter(data.testEvery, null),
      nextRunAt: nextRunOf(data.cron, data.timezone),
    },
    select: { id: true, name: true },
  });
  return { ok: true as const, policy, passphrase };
}

/**
 * Saves changes. The passphrase never changes once made (older backups need
 * it); switching encryption on for the first time makes one and returns it.
 */
export async function updatePolicy(id: string, data: Checked) {
  const current = await db.backupPolicy.findUnique({
    where: { id },
    select: { paused: true, passphraseEnc: true, allDatabases: true, dbName: true, cron: true, timezone: true, testEvery: true, testDbUser: true, lastTestedAt: true },
  });
  if (!current) return { ok: false as const, error: "notFound" as const };
  const missing = await targetsExist(data);
  if (missing) return missing;
  const passphrase = data.encrypt && !current.passphraseEnc ? generatePassphrase() : null;
  const policy = await db.backupPolicy.update({
    where: { id },
    data: {
      ...fields(data),
      extraStorages: { deleteMany: {}, create: extraStorages(data) },
      ...(isDatabase(data.sourceType) && data.dbPassword ? { dbPasswordEnc: sealSecret(data.dbPassword) } : {}),
      ...(!isDatabase(data.sourceType) ? { dbPasswordEnc: null } : {}),
      ...(passphrase ? { passphraseEnc: sealSecret(passphrase) } : {}),
      nextRunAt: current.paused ? null : nextRunOf(data.cron, data.timezone),
      ...(data.testDbUser && data.testDbPassword
        ? { testDbPasswordEnc: sealSecret(data.testDbPassword) }
        : data.testDbUser !== (current.testDbUser ?? "")
          ? { testDbPasswordEnc: null }
          : {}),
      ...(data.testEvery !== current.testEvery ? { nextTestAt: nextTestAfter(data.testEvery, current.lastTestedAt) } : {}),
      ...(data.cron !== current.cron || data.timezone !== current.timezone ? watchFromNow() : {}),
    },
    select: { id: true, name: true },
  });
  if (data.allDatabases !== current.allDatabases || (current.dbName ?? "") !== data.dbName) await regroup(id, data);
  if (data.testEvery !== current.testEvery && data.testEvery !== "OFF") {
    for (const row of await db.policyDatabase.findMany({ where: { policyId: id }, select: { id: true, lastTestedAt: true } })) {
      await db.policyDatabase.update({
        where: { id: row.id },
        data: { nextTestAt: row.lastTestedAt ? nextTestAfter(data.testEvery, row.lastTestedAt) : null },
      });
    }
  }
  return { ok: true as const, policy, passphrase };
}

/**
 * The policy went from one database to all, or back: its older backups go on
 * counting with the new ones of the same database, hold included.
 */
async function regroup(policyId: string, data: Checked) {
  if (data.allDatabases) {
    await db.$transaction(async (tx) => {
      const { cleanHoldAt, cleanHoldJobId } = await tx.backupPolicy.findUniqueOrThrow({
        where: { id: policyId },
        select: { cleanHoldAt: true, cleanHoldJobId: true },
      });
      const rows = await tx.artifact.findMany({ where: { policyId, database: null }, select: { id: true, jobId: true, source: true } });
      const names = new Map<string, typeof rows>();
      for (const row of rows) {
        const source = savedSource(row.source);
        if (!source || source.type === "DIRECTORY" || !usableName(source.name)) continue;
        names.set(source.name, [...(names.get(source.name) ?? []), row]);
      }
      for (const [name, copies] of names) {
        await tx.artifact.updateMany({ where: { id: { in: copies.map((row) => row.id) } }, data: { database: name } });
        // The hold goes with the database whose backup was too small.
        const held = !!cleanHoldAt && copies.some((row) => row.jobId === cleanHoldJobId);
        const hold = held ? { cleanHoldAt, cleanHoldJobId } : {};
        await tx.policyDatabase.upsert({
          where: { policyId_name: { policyId, name } },
          create: { policyId, name, lastSeenAt: new Date(), ...hold },
          update: hold,
        });
        if (held) await tx.backupPolicy.update({ where: { id: policyId }, data: { cleanHoldAt: null, cleanHoldJobId: null } });
      }
    });
    return;
  }
  if (!data.dbName) return;
  await db.$transaction(async (tx) => {
    const row = await tx.policyDatabase.findUnique({ where: { policyId_name: { policyId, name: data.dbName } } });
    if (!row) return;
    await tx.artifact.updateMany({ where: { policyId, database: data.dbName }, data: { database: null } });
    if (row.cleanHoldAt) {
      await tx.backupPolicy.update({ where: { id: policyId }, data: { cleanHoldAt: row.cleanHoldAt, cleanHoldJobId: row.cleanHoldJobId } });
    }
    await tx.policyDatabase.delete({ where: { id: row.id } });
  });
}

const policySelect = {
  id: true,
  name: true,
  sourceType: true,
  dbHost: true,
  dbPort: true,
  dbUser: true,
  dbName: true,
  allDatabases: true,
  dbExcludes: true,
  dbPasswordEnc: true,
  sourcePath: true,
  excludes: true,
  frequency: true,
  scheduleTime: true,
  weekday: true,
  monthDay: true,
  cron: true,
  timezone: true,
  compressionLevel: true,
  encrypt: true,
  passphraseEnc: true,
  retentionMode: true,
  retentionValue: true,
  keepDaily: true,
  keepWeekly: true,
  keepMonthly: true,
  autoClean: true,
  testEvery: true,
  nextTestAt: true,
  lastTestedAt: true,
  testDbUser: true,
  testDbPasswordEnc: true,
  paused: true,
  nextRunAt: true,
  lastRunAt: true,
  createdAt: true,
  server: { select: { id: true, name: true } },
  storage: { select: { id: true, name: true, bucket: true } },
  extraStorages: { orderBy: { position: "asc" }, select: { storage: { select: { id: true, name: true, bucket: true } } } },
} as const;

type StorageRef = { id: string; name: string; bucket: string };

/** Secrets become yes/no flags before anything reaches a screen. */
function publicPolicy<T extends { dbPasswordEnc: string | null; passphraseEnc: string | null; testDbPasswordEnc: string | null; excludes: unknown; dbExcludes: unknown; storage: StorageRef; extraStorages: Array<{ storage: StorageRef }> }>(
  row: T,
) {
  const { dbPasswordEnc, passphraseEnc, testDbPasswordEnc, excludes, dbExcludes, extraStorages, ...rest } = row;
  return {
    ...rest,
    /** Every storage its backups are kept in, the main one first. */
    storages: [row.storage, ...extraStorages.map((extra) => extra.storage)],
    excludes: Array.isArray(excludes) ? (excludes as string[]) : [],
    dbExcludes: excludesOf(dbExcludes),
    hasDbPassword: !!dbPasswordEnc,
    hasTestDbPassword: !!testDbPasswordEnc,
    hasPassphrase: !!passphraseEnc,
  };
}

export async function listPolicies() {
  const rows = await db.backupPolicy.findMany({ select: policySelect, orderBy: { createdAt: "asc" } });
  const counts = await backupCounts();
  return rows.map((row) => ({ ...publicPolicy(row), backups: counts.get(row.id) ?? 0 }));
}

export type PolicyRow = Awaited<ReturnType<typeof listPolicies>>[number];

export async function getPolicy(id: string) {
  const row = await db.backupPolicy.findUnique({ where: { id }, select: policySelect });
  return row ? publicPolicy(row) : null;
}

export async function setPaused(id: string, paused: boolean) {
  const policy = await db.backupPolicy.findUnique({ where: { id }, select: { cron: true, timezone: true, name: true } });
  if (!policy) return null;
  await db.backupPolicy.update({
    where: { id },
    data: { paused, nextRunAt: paused ? null : nextRunOf(policy.cron, policy.timezone), ...(paused ? {} : watchFromNow()) },
  });
  return policy.name;
}

/**
 * Refused while backups of it are still in storage (verified, or uploading):
 * they'd lose their policy, and with it their passphrase.
 */
export async function deletePolicy(id: string): Promise<{ ok: true; name: string } | Invalid> {
  const policy = await db.backupPolicy.findUnique({
    where: { id },
    select: { name: true, _count: { select: { artifacts: { where: { status: { in: ["VERIFIED", "UPLOADING"] } } } } } },
  });
  if (!policy) return { ok: false, error: "notFound" };
  if (policy._count.artifacts > 0) return { ok: false, error: "policyHasBackups" };
  await db.$transaction([
    db.artifact.deleteMany({ where: { policyId: id } }),
    db.backupPolicy.delete({ where: { id } }),
  ]);
  return { ok: true, name: policy.name };
}

export async function readPassphrase(id: string) {
  const policy = await db.backupPolicy.findUnique({ where: { id }, select: { passphraseEnc: true, name: true } });
  if (!policy?.passphraseEnc) return null;
  return { name: policy.name, passphrase: openSecret(policy.passphraseEnc) };
}

/** Servers and storage to pick from in the policy form. */
export async function policyChoices() {
  const [servers, storage] = await Promise.all([
    db.server.findMany({ select: { id: true, name: true }, orderBy: { createdAt: "asc" } }),
    db.storageConnection.findMany({ select: { id: true, name: true, bucket: true }, orderBy: { createdAt: "asc" } }),
  ]);
  return { servers, storage };
}
