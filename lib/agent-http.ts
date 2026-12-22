import type { ApiError } from "@/lib/agent-protocol";
import { authenticateAgent, type AgentIdentity } from "@/lib/server/agent";

/**
 * Glue between the agent API's route handlers and lib/server. Plain Web
 * Request/Response, so the handlers stay a few lines each and a move to
 * another framework only rewrites this file and the routes.
 */

const NO_STORE = { "Cache-Control": "no-store" };
/** The largest body an agent sends: an upload request for 10 000 parts is about 300 KB. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: NO_STORE });
}

export function apiError(status: number, error: string, message: string) {
  return json({ error, message } satisfies ApiError, status);
}

/** The caller's address, as the reverse proxy reports it (null when run directly). */
export function requestIp(request: Request): string | null {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || null;
  // "::ffff:192.168.1.5" is an IPv4 address seen through an IPv6 socket.
  return ip ? ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, "") : null;
}

/** The JSON body, or a 400/413 response. */
export async function readBody<T>(request: Request): Promise<T | Response> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return apiError(413, "bodyTooLarge", "The request body is too large.");
  if (!text) return {} as T;
  try {
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    return value as T;
  } catch {
    return apiError(400, "badJson", "The body must be a JSON object.");
  }
}

/** The calling agent, or a 401 response telling it its token no longer works. */
export async function requireAgent(request: Request): Promise<AgentIdentity | Response> {
  const agent = await authenticateAgent(request.headers.get("authorization"));
  return agent ?? apiError(401, "unauthorized", "This agent's token is unknown or was revoked. Reinstall it from the server page.");
}

type Refused = { ok: false; status: number; error: string; message: string };

/** Turns a service result ({ ok: false, status, error, message } or data) into a response. */
export function reply(result: Refused | ({ ok: true } & object)) {
  if (!result.ok) return apiError(result.status, result.error, result.message);
  const data: Record<string, unknown> = { ...result };
  delete data.ok;
  return json(data);
}

/** For route handlers: unexpected errors become a 500 the agent retries, with the cause in the app's log. */
export async function guarded(name: string, handler: () => Promise<Response>): Promise<Response> {
  try {
    return await handler();
  } catch (error) {
    console.error(`[agent-api] ${name} failed`, error);
    return apiError(500, "serverError", "The app hit an error. The agent will try again.");
  }
}
