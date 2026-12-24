import { versionAtLeast, type AgentInfo, type AgentUpdate } from "@/lib/agent-protocol";
import { agentRelease } from "@/lib/server/agent-release";
import { audit } from "@/lib/server/audit";
import { randomToken, sha256Hex } from "@/lib/server/crypto";
import { db } from "@/lib/server/db";
import { notify } from "@/lib/server/notifications";
import { getAgentAutoUpdate } from "@/lib/server/settings";

/**
 * Who an agent is: one server, one live token. Enrolling swaps the one-time
 * install token for a long-lived agent token (only its hash is kept);
 * revoking it on the server page cuts the agent off on its next request.
 */

export type AgentIdentity = { serverId: string; serverName: string; credentialId: string };

/** Trims what an agent reports to the column sizes (it is still input from outside). */
function cleanInfo(info: Partial<AgentInfo> | null | undefined, ip: string | null) {
  info ??= {};
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) || null : null);
  const bytes = (value: unknown) => {
    const n = typeof value === "number" ? value : NaN;
    return Number.isSafeInteger(Math.floor(n)) && n >= 0 ? BigInt(Math.floor(n)) : null;
  };
  return {
    hostname: text(info.hostname, 191),
    os: text(info.os, 191),
    arch: text(info.arch, 32),
    agentVersion: text(info.agentVersion, 32),
    ipAddress: ip ? ip.slice(0, 64) : null,
    diskFreeBytes: bytes(info.diskFreeBytes),
    diskTotalBytes: bytes(info.diskTotalBytes),
  };
}

/** The agent behind a bearer token, or null if it's unknown or revoked. */
export async function authenticateAgent(authorization: string | null): Promise<AgentIdentity | null> {
  const match = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(authorization ?? "");
  if (!match) return null;
  const credential = await db.agentCredential.findUnique({
    where: { tokenHash: sha256Hex(match[1]) },
    select: { id: true, revokedAt: true, server: { select: { id: true, name: true } } },
  });
  if (!credential || credential.revokedAt) return null;
  return { serverId: credential.server.id, serverName: credential.server.name, credentialId: credential.id };
}

export type EnrollResult =
  | { ok: true; agentToken: string; server: { id: string; name: string } }
  | { ok: false; error: "tokenInvalid" };

/**
 * Trades a one-time install token for the agent token. Any earlier agent of
 * the same server is cut off: a server has one agent at a time.
 */
export async function enrollAgent(token: string, info: AgentInfo, ip: string | null): Promise<EnrollResult> {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return { ok: false, error: "tokenInvalid" };
  const now = new Date();
  const enrollment = await db.enrollmentToken.findUnique({
    where: { tokenHash: sha256Hex(token) },
    select: { id: true, serverId: true, usedAt: true, expiresAt: true, server: { select: { name: true } } },
  });
  if (!enrollment || enrollment.usedAt || enrollment.expiresAt <= now) return { ok: false, error: "tokenInvalid" };

  const reported = cleanInfo(info, ip);
  const agentToken = randomToken(32);
  const claimed = await db.$transaction(async (tx) => {
    // Only one request can use the token, even if two arrive at once.
    const used = await tx.enrollmentToken.updateMany({
      where: { id: enrollment.id, usedAt: null },
      data: { usedAt: now },
    });
    if (used.count !== 1) return false;
    await tx.agentCredential.updateMany({
      where: { serverId: enrollment.serverId, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.agentCredential.create({ data: { serverId: enrollment.serverId, tokenHash: sha256Hex(agentToken) } });
    await tx.server.update({
      where: { id: enrollment.serverId },
      data: { ...reported, enrolledAt: now, lastSeenAt: now, offlineNotifiedAt: null },
    });
    return true;
  });
  if (!claimed) return { ok: false, error: "tokenInvalid" };

  await audit({
    actor: { type: "AGENT", id: enrollment.serverId, name: enrollment.server.name },
    action: "agent.enroll",
    target: { type: "server", id: enrollment.serverId, name: enrollment.server.name },
    details: { hostname: reported.hostname, version: reported.agentVersion },
    ip,
  });
  return { ok: true, agentToken, server: { id: enrollment.serverId, name: enrollment.server.name } };
}

/**
 * The agent is alive: what it reports about its machine, and when. If it had
 * been reported offline, the owner hears that it's back.
 */
export async function recordHeartbeat(agent: AgentIdentity, info: AgentInfo, ip: string | null) {
  const now = new Date();
  const before = await db.server.findUnique({
    where: { id: agent.serverId },
    select: { lastSeenAt: true, offlineNotifiedAt: true },
  });
  await db.$transaction([
    db.server.update({
      where: { id: agent.serverId },
      data: { ...cleanInfo(info, ip), lastSeenAt: now, offlineNotifiedAt: null },
    }),
    db.agentCredential.update({ where: { id: agent.credentialId }, data: { lastUsedAt: now } }),
  ]);
  if (before?.offlineNotifiedAt) {
    await notify("AGENT_ONLINE", {
      serverId: agent.serverId,
      serverName: agent.serverName,
      lastSeenAt: before.lastSeenAt?.toISOString() ?? null,
    });
  }
  return { at: now, update: await updateFor(info?.agentVersion) };
}

/** The newer agent to offer, if there is one and automatic updates are on. */
async function updateFor(version: unknown): Promise<AgentUpdate | undefined> {
  if (typeof version !== "string" || !version) return undefined;
  const release = await agentRelease();
  if (!release || versionAtLeast(version, release.version)) return undefined;
  if (!(await getAgentAutoUpdate())) return undefined;
  return { version: release.version, sha256: release.sha256 };
}

/** An agent silent this long is reported offline (by email, once, until it's back). */
export const OFFLINE_ALERT_MS = 10 * 60_000;

/** The worker's look for connected agents that went quiet. */
export async function flagOfflineAgents(now = new Date()) {
  const quiet = await db.server.findMany({
    where: {
      enrolledAt: { not: null },
      offlineNotifiedAt: null,
      lastSeenAt: { lt: new Date(now.getTime() - OFFLINE_ALERT_MS) },
      credentials: { some: { revokedAt: null } },
    },
    select: { id: true, name: true, lastSeenAt: true },
  });
  let flagged = 0;
  for (const server of quiet) {
    const marked = await db.server.updateMany({
      where: { id: server.id, offlineNotifiedAt: null },
      data: { offlineNotifiedAt: now },
    });
    if (marked.count !== 1) continue;
    flagged++;
    await notify("AGENT_OFFLINE", {
      serverId: server.id,
      serverName: server.name,
      lastSeenAt: server.lastSeenAt?.toISOString() ?? null,
    });
  }
  return flagged;
}
