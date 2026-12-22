import type { ActorType, Prisma } from "@/lib/generated/prisma/client";
import { db } from "@/lib/server/db";

export type Actor =
  | { type: "USER"; id: string; name: string }
  | { type: "AGENT"; id: string; name: string }
  | { type: "SYSTEM" };

/** The newest entries first; `before` (an id) pages further back. */
export async function listAudit(limit = 100, before?: bigint) {
  const rows = await db.auditEvent.findMany({
    where: before ? { id: { lt: before } } : undefined,
    orderBy: { id: "desc" },
    take: limit,
  });
  return rows.map((row) => ({ ...row, id: row.id.toString() }));
}

/**
 * Adds a line to the audit log. Never throws: a failed audit write must not
 * undo the change it describes, so it is reported to the console instead.
 */
export async function audit(entry: {
  actor: Actor;
  action: string;
  target?: { type: string; id: string; name?: string | null };
  details?: Prisma.InputJsonValue;
  ip?: string | null;
}) {
  try {
    await db.auditEvent.create({
      data: {
        actorType: entry.actor.type as ActorType,
        actorId: entry.actor.type === "SYSTEM" ? null : entry.actor.id,
        actorName: entry.actor.type === "SYSTEM" ? null : entry.actor.name,
        action: entry.action,
        targetType: entry.target?.type,
        targetId: entry.target?.id,
        targetName: entry.target?.name ?? null,
        details: entry.details,
        ip: entry.ip ?? null,
      },
    });
  } catch (error) {
    console.error("[audit] could not record", entry.action, error);
  }
}
