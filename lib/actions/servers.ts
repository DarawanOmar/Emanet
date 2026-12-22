"use server";

import { done, fail, type ActionResult } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { audit } from "@/lib/server/audit";
import { db } from "@/lib/server/db";
import {
  checkServer,
  createServer,
  deleteServer,
  installCommand,
  issueEnrollment,
  revokeAgent,
  updateServer,
  type ServerInput,
} from "@/lib/server/servers";

/** Creates (id null) or updates a server. */
export async function saveServerAction(
  id: string | null,
  input: ServerInput,
): Promise<ActionResult<{ id: string }>> {
  const { actor, ip } = await owner();
  const checked = checkServer(input);
  if (!checked.ok) return fail(checked.error, checked.field);
  if (id && !(await db.server.count({ where: { id } }))) return fail("notFound");

  const server = id ? await updateServer(id, checked.data) : await createServer(checked.data);
  await audit({
    actor,
    ip,
    action: id ? "server.update" : "server.create",
    target: { type: "server", id: server.id, name: server.name },
  });
  refreshAll();
  return done({ id: server.id });
}

/** A new one-time install command. The token is shown now and never stored in clear. */
export async function installCommandAction(
  serverId: string,
): Promise<ActionResult<{ command: string; expiresAt: string }>> {
  const { actor, ip } = await owner();
  const server = await db.server.findUnique({ where: { id: serverId }, select: { name: true } });
  if (!server) return fail("notFound");
  const { token, expiresAt } = await issueEnrollment(serverId);
  await audit({
    actor,
    ip,
    action: "server.install-command",
    target: { type: "server", id: serverId, name: server.name },
  });
  return done({ command: installCommand(token), expiresAt: expiresAt.toISOString() });
}

export async function revokeAgentAction(serverId: string): Promise<ActionResult> {
  const { actor, ip } = await owner();
  const server = await db.server.findUnique({ where: { id: serverId }, select: { name: true } });
  if (!server) return fail("notFound");
  const count = await revokeAgent(serverId);
  await audit({
    actor,
    ip,
    action: "server.revoke",
    target: { type: "server", id: serverId, name: server.name },
    details: { credentials: count },
  });
  refreshAll();
  return done();
}

export async function deleteServerAction(serverId: string): Promise<ActionResult> {
  const { actor, ip } = await owner();
  const result = await deleteServer(serverId);
  if (!result.ok) return fail(result.error);
  await audit({ actor, ip, action: "server.delete", target: { type: "server", id: serverId, name: result.name } });
  refreshAll();
  return done();
}
