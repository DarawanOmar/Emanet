import type { HeartbeatRequest, HeartbeatResponse } from "@/lib/agent-protocol";
import { guarded, json, readBody, requestIp, requireAgent } from "@/lib/agent-http";
import { recordHeartbeat } from "@/lib/server/agent";

/** The agent is alive; what it reports about its machine. */
export async function POST(request: Request) {
  return guarded("heartbeat", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const body = await readBody<HeartbeatRequest>(request);
    if (body instanceof Response) return body;
    const { at, update } = await recordHeartbeat(agent, body, requestIp(request));
    return json({ ok: true, serverTime: at.toISOString(), ...(update ? { update } : {}) } satisfies HeartbeatResponse);
  });
}
