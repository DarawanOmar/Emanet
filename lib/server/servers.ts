import type { ServerEnvironment } from "@/lib/generated/prisma/client";
import { randomToken, sha256Hex } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import { ONLINE_WINDOW_MS } from "@/lib/server/overview";
import type { Invalid } from "@/lib/server/storage";

export const ENVIRONMENTS = ["PRODUCTION", "STAGING", "DEVELOPMENT", "OTHER"] as const satisfies readonly ServerEnvironment[];

/** How long the one-time install command works. */
export const ENROLL_TTL_MS = 60 * 60_000;

export type ServerInput = { name: string; environment: ServerEnvironment; notes: string };

export function checkServer(raw: ServerInput): { ok: true; data: ServerInput } | Invalid {
  const data = { ...raw, name: raw.name.trim(), notes: raw.notes.trim() };
  if (data.name.length < 2 || data.name.length > 60) return { ok: false, error: "nameShort", field: "name" };
  if (!ENVIRONMENTS.includes(data.environment)) return { ok: false, error: "generic", field: "environment" };
  if (data.notes.length > 500) return { ok: false, error: "notesLong", field: "notes" };
  return { ok: true, data };
}

/**
 * never: no agent has connected yet · online / offline: by its last check-in ·
 * revoked: it connected once, but its access was taken away.
 */
export type ServerStatus = "never" | "online" | "offline" | "revoked";

export function serverStatus(
  server: { enrolledAt: Date | null; lastSeenAt: Date | null; activeCredentials: number },
  now = Date.now(),
): ServerStatus {
  if (!server.enrolledAt) return "never";
  if (server.activeCredentials === 0) return "revoked";
  return server.lastSeenAt && now - server.lastSeenAt.getTime() < ONLINE_WINDOW_MS ? "online" : "offline";
}

const serverSelect = {
  id: true,
  name: true,
  environment: true,
  notes: true,
  hostname: true,
  os: true,
  arch: true,
  agentVersion: true,
  ipAddress: true,
  diskFreeBytes: true,
  diskTotalBytes: true,
  enrolledAt: true,
  lastSeenAt: true,
  createdAt: true,
  _count: { select: { policies: true, credentials: { where: { revokedAt: null } } } },
} as const;

function withStatus<T extends { enrolledAt: Date | null; lastSeenAt: Date | null; _count: { credentials: number } }>(
  server: T,
) {
  return { ...server, status: serverStatus({ ...server, activeCredentials: server._count.credentials }) };
}

export async function listServers() {
  const rows = await db.server.findMany({ select: serverSelect, orderBy: { createdAt: "asc" } });
  return rows.map(withStatus);
}

export type ServerRow = Awaited<ReturnType<typeof listServers>>[number];

export async function getServer(id: string) {
  const server = await db.server.findUnique({ where: { id }, select: serverSelect });
  return server ? withStatus(server) : null;
}

export function createServer(data: ServerInput) {
  return db.server.create({
    data: { name: data.name, environment: data.environment, notes: data.notes || null },
    select: { id: true, name: true },
  });
}

export function updateServer(id: string, data: ServerInput) {
  return db.server.update({
    where: { id },
    data: { name: data.name, environment: data.environment, notes: data.notes || null },
    select: { id: true, name: true },
  });
}

/**
 * A fresh one-time enrollment token; any earlier unused one stops working.
 * The token itself is returned only here; the database keeps its hash.
 */
export async function issueEnrollment(serverId: string) {
  const token = randomToken(24);
  const expiresAt = new Date(Date.now() + ENROLL_TTL_MS);
  await db.$transaction([
    db.enrollmentToken.deleteMany({ where: { serverId, usedAt: null } }),
    db.enrollmentToken.create({ data: { serverId, tokenHash: sha256Hex(token), expiresAt } }),
  ]);
  return { token, expiresAt };
}

/** The line to run on the server as root (the install script arrives with the agent, phase 2). */
export function installCommand(token: string) {
  const base = (process.env.APP_URL ?? "http://localhost:3100").replace(/\/+$/, "");
  return `curl -fsSL ${base}/api/agent/v1/install.sh | sudo bash -s -- --token ${token}`;
}

/** Cuts the agent off: its token stops working on the next request. */
export async function revokeAgent(serverId: string) {
  const { count } = await db.agentCredential.updateMany({
    where: { serverId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await db.enrollmentToken.deleteMany({ where: { serverId, usedAt: null } });
  return count;
}

export async function deleteServer(id: string): Promise<{ ok: true; name: string } | Invalid> {
  const server = await db.server.findUnique({
    where: { id },
    select: { name: true, _count: { select: { policies: true } } },
  });
  if (!server) return { ok: false, error: "notFound" };
  if (server._count.policies > 0) return { ok: false, error: "serverInUse" };
  await db.server.delete({ where: { id } });
  return { ok: true, name: server.name };
}
