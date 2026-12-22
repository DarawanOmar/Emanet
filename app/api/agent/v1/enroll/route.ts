import type { EnrollRequest, EnrollResponse } from "@/lib/agent-protocol";
import { apiError, guarded, json, readBody, requestIp } from "@/lib/agent-http";
import { enrollAgent } from "@/lib/server/agent";
import { allowAttempt } from "@/lib/server/rate-limit";

/** One-time install token → the agent's own token. */
export async function POST(request: Request) {
  return guarded("enroll", async () => {
    const ip = requestIp(request);
    if (!allowAttempt(`enroll:${ip ?? "unknown"}`, 10)) {
      return apiError(429, "tooManyAttempts", "Too many attempts. Wait a minute and try again.");
    }
    const body = await readBody<EnrollRequest>(request);
    if (body instanceof Response) return body;
    const result = await enrollAgent(body.token, body.info, ip);
    if (!result.ok) {
      return apiError(
        401,
        result.error,
        "This install command is used up or expired. Create a new one on the server's page.",
      );
    }
    return json({ agentToken: result.agentToken, server: result.server } satisfies EnrollResponse);
  });
}
