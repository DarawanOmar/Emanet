import { connection } from "next/server";
import { installScript } from "@/lib/server/install-script";

/** The install script (see lib/server/install-script.ts). Public: it holds no secret. */
export async function GET() {
  await connection();
  const appUrl = process.env.APP_URL ?? "http://localhost:3100";
  return new Response(installScript(appUrl), {
    headers: { "Content-Type": "text/x-shellscript; charset=utf-8", "Cache-Control": "no-store" },
  });
}
