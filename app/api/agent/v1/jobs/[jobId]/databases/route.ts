import type { DatabasesRequest } from "@/lib/agent-protocol";
import { guarded, readBody, reply, requireAgent } from "@/lib/agent-http";
import { finishList } from "@/lib/server/batches";

/** The databases on the server, for a policy that backs up all of them: a backup of each is queued. */
export async function POST(request: Request, ctx: RouteContext<"/api/agent/v1/jobs/[jobId]/databases">) {
  return guarded("databases", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const body = await readBody<DatabasesRequest>(request);
    if (body instanceof Response) return body;
    const { jobId } = await ctx.params;
    return reply(await finishList(agent.serverId, jobId, body));
  });
}
