import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

/** A small S3 in memory, with faults to switch on. Its one bucket is "good". */
export async function startFakeS3() {
  const objects = new Map<string, { body: Buffer; etag: string }>();
  const uploads = new Map<string, Map<number, Buffer>>();
  const s3 = {
    url: "",
    objects,
    uploads,
    /** This many HEADs of a file answer 500. */
    failHeads: 0,
    /** This many deletes of a file answer 500. */
    failDeletes: 0,
    /** This many "complete upload" calls do the work, then answer 500. */
    loseCompletes: 0,
    /** Accepts connections and never answers. */
    hang: false,
    close: async () => undefined as void,
  };

  const server = http.createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    if (s3.hang) return;
    const body = Buffer.concat(chunks);
    const url = new URL(request.url!, "http://s3");
    const [, bucket, ...rest] = decodeURIComponent(url.pathname).split("/");
    const key = rest.join("/");
    const upload = url.searchParams.get("uploadId");
    const head = request.method === "HEAD";
    const xml = (status: number, text = "") => response.writeHead(status, { "content-type": "application/xml" }).end(head ? undefined : text);
    const refuse = (status: number, code: string) => xml(status, `<Error><Code>${code}</Code><Message>${code}</Message></Error>`);

    if (bucket !== "good") return refuse(404, "NoSuchBucket");
    if (request.method === "POST" && url.searchParams.has("uploads")) {
      const id = randomBytes(8).toString("hex");
      uploads.set(id, new Map());
      return xml(200, `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    if (upload) {
      const parts = uploads.get(upload);
      if (!parts) return refuse(404, "NoSuchUpload");
      if (request.method === "PUT") {
        const md5 = createHash("md5").update(body).digest();
        if (request.headers["content-md5"] !== md5.toString("base64")) return refuse(400, "BadDigest");
        parts.set(Number(url.searchParams.get("partNumber")), body);
        return response.writeHead(200, { etag: `"${md5.toString("hex")}"` }).end();
      }
      uploads.delete(upload);
      if (request.method === "DELETE") return response.writeHead(204).end();
      const list = [...parts].sort((a, b) => a[0] - b[0]).map(([, part]) => part);
      const md5s = Buffer.concat(list.map((part) => createHash("md5").update(part).digest()));
      const etag = `${createHash("md5").update(md5s).digest("hex")}-${list.length}`;
      objects.set(key, { body: Buffer.concat(list), etag });
      if (s3.loseCompletes > 0) return void (s3.loseCompletes--, refuse(500, "InternalError"));
      return xml(200, `<CompleteMultipartUploadResult><ETag>"${etag}"</ETag></CompleteMultipartUploadResult>`);
    }
    if (request.method === "DELETE") {
      if (s3.failDeletes > 0) return void (s3.failDeletes--, refuse(500, "InternalError"));
      objects.delete(key);
      return response.writeHead(204).end();
    }
    if (!key) return xml(200);
    if (head && s3.failHeads > 0) return void (s3.failHeads--, xml(500));
    const object = objects.get(key);
    if (!object) return refuse(404, "NoSuchKey");
    response.writeHead(200, { "content-length": object.body.length, etag: `"${object.etag}"` }).end(head ? undefined : object.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  s3.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  s3.close = () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  return s3;
}
