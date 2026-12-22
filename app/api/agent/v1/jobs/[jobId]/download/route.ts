import { guarded, reply, requireAgent } from "@/lib/agent-http";
import { freshDownload } from "@/lib/server/restore";

/** A fresh presigned link to the backup file a restore is downloading. */
export async function POST(request: Request, ctx: RouteContext<"/api/agent/v1/jobs/[jobId]/download">) {
  return guarded("download", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const { jobId } = await ctx.params;
    return reply(await freshDownload(agent.serverId, jobId));
  });
}
