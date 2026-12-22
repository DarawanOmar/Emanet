import { serveFile } from "@/lib/server/file-links";

/** A backup kept in Google Drive, for whoever holds a link the app made (lib/server/file-links.ts). */
export async function GET(request: Request, ctx: RouteContext<"/api/files/[token]">) {
  const { token } = await ctx.params;
  return serveFile(token, request);
}
