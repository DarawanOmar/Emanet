import type { CompleteRequest } from "@/lib/agent-protocol";
import { guarded, readBody, reply, requireAgent } from "@/lib/agent-http";
import { completeUpload } from "@/lib/server/jobs";

/** Part ETags → the app finishes the upload and verifies it. */
export async function POST(request: Request, ctx: RouteContext<"/api/agent/v1/jobs/[jobId]/complete">) {
  return guarded("complete", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const body = await readBody<CompleteRequest>(request);
    if (body instanceof Response) return body;
    const { jobId } = await ctx.params;
    return reply(await completeUpload(agent.serverId, jobId, body));
  });
}
