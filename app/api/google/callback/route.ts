import { NextResponse } from "next/server";
import { refreshAll } from "@/lib/actions/guard";
import type { DriveResult } from "@/lib/drive-results";
import { clientIp, getCurrentUser } from "@/lib/auth";
import { appUrl } from "@/lib/server/app-url";
import { audit } from "@/lib/server/audit";
import { connectDrive } from "@/lib/server/drive";
import { testStorage } from "@/lib/server/storage";
import { takeGoogleSignIn } from "@/lib/session";

/**
 * Google sends the owner back here after they let the app into their Drive
 * (or didn't). Keeps the sign-in, tests the connection, and opens Storage
 * again, which says how it went.
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const asked = await takeGoogleSignIn();
  const back = (result: DriveResult) => NextResponse.redirect(`${appUrl()}/${asked?.locale ?? "en"}/storage?drive=${result}`);

  const user = await getCurrentUser();
  if (!user || !asked || query.get("state") !== asked.state) return back("expired");
  const code = query.get("code");
  if (!code) return back("denied");

  const result = await connectDrive(asked.storageId, code);
  if (!result.ok) {
    if (result.message) console.error("[google] could not connect the Drive:", result.message);
    const shown = { notFound: "failed", driveFailed: "failed", driveDenied: "denied", driveOtherAccount: "account" } as const;
    return back(shown[result.error]);
  }
  await audit({
    actor: { type: "USER", id: user.id, name: user.name },
    ip: await clientIp(),
    action: "storage.connect",
    target: { type: "storage", id: asked.storageId, name: result.name },
  });
  const test = await testStorage(asked.storageId);
  refreshAll();
  return back(test?.ok ? "connected" : "untested");
}
