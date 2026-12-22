import { jwtVerify, SignJWT } from "jose";
import { appUrl } from "@/lib/server/app-url";
import { db } from "@/lib/server/db";
import { driveDownload, DriveError } from "@/lib/server/drive";

/**
 * Download links for backups in Google Drive. Drive has no presigned links,
 * and a token of ours would open (and could delete) every backup, so the
 * file comes through the app: the link names one backup, and runs out.
 */

const PURPOSE = "file";

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error("SESSION_SECRET is missing or too short (min 32 chars).");
  return new TextEncoder().encode(value);
}

export async function fileLink(artifactId: string, seconds: number, filename?: string) {
  // `purpose` keeps it from ever passing for a sign-in (lib/session.ts).
  const token = await new SignJWT({ purpose: PURPOSE, ...(filename ? { name: filename } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(artifactId)
    .setIssuedAt()
    .setExpirationTime(`${seconds}s`)
    .sign(secret());
  return `${appUrl()}/api/files/${token}`;
}

const plain = (status: number, text: string) => new Response(text, { status, headers: { "Cache-Control": "no-store" } });

/** Answers a link: the file, or from the byte the caller asks for (a download that goes on after a drop). */
export async function serveFile(token: string, request: Request): Promise<Response> {
  let artifactId: string;
  let name: string | null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (payload.purpose !== PURPOSE || !payload.sub) return plain(404, "No such link.");
    artifactId = payload.sub;
    name = typeof payload.name === "string" ? payload.name : null;
  } catch (error) {
    // The agent asks for a fresh link when it reads "expired".
    const expired = (error as { code?: string }).code === "ERR_JWT_EXPIRED";
    return expired ? plain(403, "This link has expired.") : plain(404, "No such link.");
  }

  const artifact = await db.artifact.findUnique({ where: { id: artifactId }, include: { storage: true } });
  if (!artifact || artifact.status !== "VERIFIED" || artifact.storage.provider !== "GDRIVE" || !artifact.versionId) {
    return plain(404, "This backup is no longer available.");
  }
  const asked = request.headers.get("range");
  const range = asked && /^bytes=\d+-\d*$/.test(asked) ? asked : null;
  try {
    const file = await driveDownload(artifact.storage, artifact.versionId, range, request.signal);
    const headers = new Headers({
      "Content-Type": "application/octet-stream",
      "Cache-Control": "private, no-store",
      "Accept-Ranges": "bytes",
      // Nginx would otherwise save a big file to its own disk first.
      "X-Accel-Buffering": "no",
    });
    for (const header of ["content-length", "content-range"]) {
      const value = file.headers.get(header);
      if (value) headers.set(header, value);
    }
    if (name) headers.set("Content-Disposition", `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, "_")}"`);
    return new Response(file.body, { status: file.status, headers });
  } catch (error) {
    if (request.signal.aborted) return plain(499, "");
    console.error("[files] could not read from Google Drive", artifactId, error);
    if (error instanceof DriveError && error.status === 416) return plain(416, "Nothing from that byte on.");
    return plain(502, error instanceof Error ? `${error.name}: ${error.message}` : "Google Drive didn't answer.");
  }
}
