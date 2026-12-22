import type { ClaimResponse } from "@/lib/agent-protocol";
import { guarded, json, requireAgent } from "@/lib/agent-http";
import { claimJob } from "@/lib/server/claim";

/** The next queued run for this agent's server, or { job: null }. */
export async function POST(request: Request) {
  return guarded("claim", async () => {
    const agent = await requireAgent(request);
    if (agent instanceof Response) return agent;
    const job = await claimJob(agent.serverId);
    return json({ job } satisfies ClaimResponse);
  });
}
