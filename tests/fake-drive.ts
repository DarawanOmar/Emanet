import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

type File = { name: string; body: Buffer; parents: string[]; folder: boolean; trashed: boolean };

/** A small Google (sign-in and Drive) in memory, with faults to switch on. */
export async function startFakeDrive() {
  const files = new Map<string, File>();
  const sessions = new Map<string, { id: string; meta: { name: string; parents?: string[] }; size: number; got: Buffer }>();
  const drive = {
    url: "",
    files,
    sessions,
    /** Whose Drive the next sign-in opens. */
    account: "person-1",
    scope: "https://www.googleapis.com/auth/drive.file",
    /** The refresh token no longer works. */
    revoked: false,
    /** This many pieces of an upload answer 503 after half of them was kept. */
    breakPieces: 0,
    /** Forget every open upload session at the next piece. */
    dropSessions: false,
    full: false,
    /** Change a byte of the next finished upload. */
    corrupt: false,
    /** Every Authorization header an upload session was sent: must stay empty. */
    tokensOnSessions: [] as string[],
    close: async () => undefined as void,
  };
  const accounts = new Map<string, string>();
  /** Access tokens Google has handed out, and whose they are. */
  const access = new Map<string, string>();

  const server = http.createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(request.url!, "http://drive");
    const json = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    const refuse = (status: number, reason: string) => json(status, { error: { code: status, message: reason, errors: [{ reason }] } });

    // The consent page, with the owner always saying yes.
    if (url.pathname === "/auth") {
      const back = new URL(url.searchParams.get("redirect_uri")!);
      back.search = new URLSearchParams({ code: "code", state: url.searchParams.get("state")! }).toString();
      return response.writeHead(302, { location: back.href }).end();
    }
    if (url.pathname === "/token") {
      const form = new URLSearchParams(body.toString());
      if (form.get("client_secret") !== "secret") return json(401, { error: "invalid_client" });
      const code = form.get("grant_type") === "authorization_code";
      const refresh = code ? `refresh-${randomBytes(4).toString("hex")}` : form.get("refresh_token")!;
      if (code) accounts.set(refresh, drive.account);
      if (drive.revoked || !accounts.has(refresh)) return json(400, { error: "invalid_grant" });
      const token = randomBytes(8).toString("hex");
      access.set(token, accounts.get(refresh)!);
      return json(200, { access_token: token, expires_in: 3600, scope: drive.scope, ...(code ? { refresh_token: refresh } : {}) });
    }

    if (url.pathname.startsWith("/session/")) {
      if (request.headers.authorization) drive.tokensOnSessions.push(request.headers.authorization);
      if (drive.dropSessions) {
        drive.dropSessions = false;
        sessions.clear();
      }
      const key = url.pathname.slice("/session/".length);
      const session = sessions.get(key);
      if (!session) return refuse(404, "notFound");
      if (request.method === "DELETE") return void (sessions.delete(key), response.writeHead(499).end());
      if (drive.full) return refuse(403, "storageQuotaExceeded");
      const goOn = () => response.writeHead(308, session.got.length ? { range: `bytes=0-${session.got.length - 1}` } : {}).end();
      const range = /^bytes (\d+)-\d+\/\d+$/.exec(request.headers["content-range"] ?? `bytes 0-0/${session.size}`);
      if (range && !files.has(session.id)) {
        if (Number(range[1]) !== session.got.length) return refuse(400, "badRange");
        if (drive.breakPieces > 0) {
          drive.breakPieces--;
          session.got = Buffer.concat([session.got, body.subarray(0, Math.floor(body.length / 2))]);
          return refuse(503, "backendError");
        }
        session.got = Buffer.concat([session.got, body]);
        if (session.got.length === session.size) {
          const whole = Buffer.from(session.got);
          if (drive.corrupt) whole[0] ^= 1;
          drive.corrupt = false;
          files.set(session.id, { name: session.meta.name, body: whole, parents: session.meta.parents ?? [], folder: false, trashed: false });
        }
      }
      return files.has(session.id) ? json(200, { id: session.id }) : goOn();
    }

    const who = access.get((request.headers.authorization ?? "").replace("Bearer ", ""));
    if (!who) return refuse(401, "authError");
    if (url.pathname === "/drive/v3/about") return json(200, { user: { permissionId: who, emailAddress: `${who}@example.com` } });
    if (url.pathname === "/drive/v3/files/generateIds") return json(200, { ids: [`file-${randomBytes(6).toString("hex")}`] });
    if (url.pathname === "/upload/drive/v3/files") {
      const meta = JSON.parse(body.toString()) as { id: string; name: string; parents?: string[] };
      if (files.has(meta.id)) return refuse(409, "fileIdInUse");
      const key = randomBytes(8).toString("hex");
      sessions.set(key, { id: meta.id, meta, size: Number(request.headers["x-upload-content-length"]), got: Buffer.alloc(0) });
      return response.writeHead(200, { location: `${drive.url}/session/${key}` }).end();
    }
    if (url.pathname === "/drive/v3/files" && request.method === "POST") {
      const { name } = JSON.parse(body.toString()) as { name: string };
      const id = `folder-${randomBytes(6).toString("hex")}`;
      files.set(id, { name, body: Buffer.alloc(0), parents: [], folder: true, trashed: false });
      return json(200, { id });
    }
    const id = url.pathname.slice("/drive/v3/files/".length);
    const file = files.get(id);
    // Another account's file is simply "not found".
    if (!file || who !== "person-1") return refuse(404, "notFound");
    if (request.method === "DELETE") return void (files.delete(id), response.writeHead(204).end());
    if (url.searchParams.get("alt") === "media") {
      const from = Number(/^bytes=(\d+)-$/.exec(request.headers.range ?? "")?.[1] ?? 0);
      const part = file.body.subarray(from);
      const headers = { "content-length": part.length, ...(from ? { "content-range": `bytes ${from}-${file.body.length - 1}/${file.body.length}` } : {}) };
      return response.writeHead(from ? 206 : 200, headers).end(part);
    }
    return json(200, {
      id,
      trashed: file.trashed,
      ...(file.folder ? {} : { size: String(file.body.length), sha256Checksum: createHash("sha256").update(file.body).digest("hex") }),
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  drive.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  drive.close = () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  return drive;
}
