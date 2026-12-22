import type { UploadRequest } from "@/lib/agent-protocol";
import { guarded, readBody, reply, requireAgent } from "@/lib/agent-http";
import { startUpload } from "@/lib/server/jobs";

/** Size and checksums of the finished file → presigned part URLs. */
export async function POST(request: Request, ctx: RouteContext<"/api/agent/v1/jobs/[jobId]/upload">) {
  return guarded("upload", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const body = await readBody<UploadRequest>(request);
    if (body instanceof Response) return body;
    const { jobId } = await ctx.params;
    return reply(await startUpload(agent.serverId, jobId, body));
  });
}
