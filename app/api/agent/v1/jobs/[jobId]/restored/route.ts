import type { RestoredRequest } from "@/lib/agent-protocol";
import { guarded, readBody, reply, requireAgent } from "@/lib/agent-http";
import { finishRestore } from "@/lib/server/restore";

/** The restore is done: where it went, how much, and the safety copy if one was made. */
export async function POST(request: Request, ctx: RouteContext<"/api/agent/v1/jobs/[jobId]/restored">) {
  return guarded("restored", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const body = await readBody<RestoredRequest>(request);
    if (body instanceof Response) return body;
    const { jobId } = await ctx.params;
    return reply(await finishRestore(agent.serverId, jobId, body));
  });
}
