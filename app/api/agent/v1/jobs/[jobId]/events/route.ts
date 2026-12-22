import type { EventsRequest } from "@/lib/agent-protocol";
import { guarded, readBody, reply, requireAgent } from "@/lib/agent-http";
import { recordJobEvents } from "@/lib/server/jobs";

/** Stage, progress and log lines. The reply says whether the owner cancelled the run. */
export async function POST(request: Request, ctx: RouteContext<"/api/agent/v1/jobs/[jobId]/events">) {
  return guarded("events", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const body = await readBody<EventsRequest>(request);
    if (body instanceof Response) return body;
    const { jobId } = await ctx.params;
    return reply(await recordJobEvents(agent.serverId, jobId, body));
  });
}
