import { open } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import type { UploadResponse } from "../../lib/agent-protocol";
import { setting } from "./config";
import { errorMessage } from "./log";
import type { Reporter } from "./reporter";
import { appRefused, FIRST_TRY_WINDOW_MS, passing, pause, pauseFor, REFUSED_ATTEMPTS, RefusedError, RETRY_WINDOW_MS, worthLogging } from "./retry";

const CONCURRENCY = Math.max(1, Math.min(8, Number(setting("UPLOAD_CONCURRENCY")) || 3));
/** A connection that moves no bytes for this long is dropped and the part sent again. */
const IDLE_MS = 2 * 60_000;
/** Links work for 12 hours: ask for fresh ones before they run out. */
const RENEW_AFTER_MS = 11 * 60 * 60_000;
const MIN_ATTEMPTS = 5;
const CHUNK = 256 * 1024;

type Answer = { status: number; etag: string | undefined; text: string };

function* slices(body: Buffer) {
  for (let at = 0; at < body.length; at += CHUNK) yield body.subarray(at, at + CHUNK);
}

/**
 * PUTs one part. Not fetch(): that gives up when the whole part hasn't been
 * sent and answered within 5 minutes, which a slow line can't always manage.
 * Here only silence ends the request, however long the part takes.
 */
function putPart(url: string, body: Buffer, md5: string, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const send = url.startsWith("https:") ? https.request : http.request;
    const request = send(url, { method: "PUT", headers: { "Content-MD5": md5, "Content-Length": body.length }, signal });
    request.setTimeout(IDLE_MS, () => request.destroy(new Error(`no data moved for ${IDLE_MS / 60_000} min`)));
    request.on("error", reject);
    request.on("response", (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        if (text.length < 2000) text += chunk;
      });
      const answer = () => {
        resolve({ status: response.statusCode ?? 0, etag: response.headers.etag, text: text.slice(0, 300) });
        // Refused before the whole part was sent: don't send the rest.
        if (!request.writableFinished) request.destroy();
      };
      response.on("end", answer);
      // The status is what matters, even when the connection drops after it.
      response.on("error", answer);
      response.on("close", answer);
    });
    const source = Readable.from(slices(body), { objectMode: false, highWaterMark: CHUNK });
    request.on("close", () => source.destroy());
    source.pipe(request);
  });
}

/**
 * Sends the file's parts to their presigned URLs, a few at a time. Each part
 * carries its Content-MD5, so storage refuses one that arrives damaged.
 * Old or expired links are renewed through `renew` (the same upload, signed
 * again). An outage is waited out (RETRY_WINDOW_MS): parts already sent stay.
 */
export async function uploadParts(options: {
  file: string;
  size: number;
  partSize: number;
  md5s: string[];
  upload: UploadResponse;
  renew: () => Promise<UploadResponse>;
  reporter: Reporter;
}): Promise<Array<{ partNumber: number; etag: string }>> {
  const { file, size, partSize, md5s, reporter } = options;
  let urls = options.upload.parts;
  let signedAt = Date.now();
  let renewing: Promise<void> | null = null;
  const renew = () =>
    (renewing ??= options
      .renew()
      .then((fresh) => {
        urls = fresh.parts;
        signedAt = Date.now();
      })
      .finally(() => {
        renewing = null;
      }));

  // Stops every part when the job is cancelled, or when one part has failed for good.
  const stop = new AbortController();
  const onAbort = () => stop.abort(reporter.signal.reason);
  if (reporter.signal.aborted) onAbort();
  else reporter.signal.addEventListener("abort", onAbort, { once: true });

  const handle = await open(file, "r");
  const etags: string[] = new Array(md5s.length);
  let next = 0;
  let sent = 0;
  /** When parts started failing, with none getting through since. */
  let failingSince: number | null = null;
  reporter.progress(0, size);

  const sendPart = async (index: number) => {
    const offset = index * partSize;
    const length = Math.min(partSize, size - offset);
    const body = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(body, 0, length, offset);
    if (bytesRead !== length) throw new Error(`Could not read part ${index + 1} of the backup file.`);

    let refusals = 0;
    for (let attempt = 1; ; attempt++) {
      if (stop.signal.aborted) throw stop.signal.reason;
      try {
        if (Date.now() - signedAt > RENEW_AFTER_MS) await renew();
        const url = urls[index]?.url;
        if (!url) throw new RefusedError(`The app sent no URL for part ${index + 1}.`);
        const answer = await putPart(url, body, md5s[index], stop.signal);
        if (answer.status >= 200 && answer.status < 300) {
          if (!answer.etag) throw new RefusedError("storage answered without an ETag");
          etags[index] = answer.etag;
          failingSince = null;
          return length;
        }
        if (answer.status === 403 && /expired/i.test(answer.text)) {
          await renew();
          throw new RefusedError("the upload link had expired; using a fresh one");
        }
        if (answer.status === 400 && /BadDigest|InvalidDigest/i.test(answer.text)) {
          throw new RefusedError(`storage says part ${index + 1} arrived damaged (checksum mismatch)`);
        }
        const message = `HTTP ${answer.status} ${answer.text.replace(/\s+/g, " ")}`;
        throw passing(answer.status) ? new Error(message) : new RefusedError(message);
      } catch (error) {
        if (stop.signal.aborted) throw stop.signal.reason;
        if (appRefused(error)) throw error;
        if (error instanceof RefusedError) refusals++;
        failingSince ??= Date.now();
        const patience = sent > 0 ? RETRY_WINDOW_MS : FIRST_TRY_WINDOW_MS;
        // On a slow line one try can outlast the window: a few tries are always made.
        const outage = attempt >= MIN_ATTEMPTS && Date.now() - failingSince > patience;
        if (refusals >= REFUSED_ATTEMPTS || outage) {
          throw new Error(`Part ${index + 1} failed ${attempt} times: ${errorMessage(error)}`);
        }
        if (worthLogging(attempt)) reporter.log("WARN", `Part ${index + 1}: ${errorMessage(error)}; trying again (try ${attempt} failed)`);
        await pause(pauseFor(attempt), stop.signal);
      }
    }
  };

  const worker = async () => {
    while (!stop.signal.aborted && next < md5s.length) {
      const index = next++;
      try {
        sent += await sendPart(index);
      } catch (error) {
        stop.abort(error); // the other parts stop too
        throw error;
      }
      reporter.progress(sent, size);
    }
  };
  try {
    const results = await Promise.allSettled(Array.from({ length: Math.min(CONCURRENCY, md5s.length) }, worker));
    // Every worker has stopped, so the file can be closed. They all fail with the first error.
    if (results.some((result) => result.status === "rejected") || stop.signal.aborted) throw stop.signal.reason;
  } finally {
    reporter.signal.removeEventListener("abort", onAbort);
    await handle.close();
  }
  return etags.map((etag, index) => ({ partNumber: index + 1, etag }));
}
