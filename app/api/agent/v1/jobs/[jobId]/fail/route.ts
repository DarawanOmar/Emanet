import type { FailRequest } from "@/lib/agent-protocol";
import { guarded, readBody, reply, requireAgent } from "@/lib/agent-http";
import { failJobFromAgent } from "@/lib/server/jobs";

/** The run failed, or stopped after a cancel. */
export async function POST(request: Request, ctx: RouteContext<"/api/agent/v1/jobs/[jobId]/fail">) {
  return guarded("fail", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const body = await readBody<FailRequest>(request);
    if (body instanceof Response) return body;
    const { jobId } = await ctx.params;
    return reply(await failJobFromAgent(agent.serverId, jobId, body));
  });
}
