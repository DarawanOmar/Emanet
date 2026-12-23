import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import type { DownloadResponse, RestoreJobSpec } from "../../lib/agent-protocol";
import type { Api } from "./api";
import { errorMessage } from "./log";
import type { Reporter } from "./reporter";
import { appRefused, FIRST_TRY_WINDOW_MS, passing, pause, pauseFor, REFUSED_ATTEMPTS, RefusedError, RETRY_WINDOW_MS, worthLogging } from "./retry";

/** A download that gets no bytes for this long is dropped and resumed. */
const IDLE_MS = 2 * 60_000;

/** Aborts on the job's signal, or when `touch()` hasn't been called for `idleMs`. */
function idleGuard(parent: AbortSignal, idleMs: number) {
  const controller = new AbortController();
  let timer: NodeJS.Timeout;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error(`no data for ${idleMs / 60_000} min`)), idleMs);
  };
  const onAbort = () => controller.abort(parent.reason);
  if (parent.aborted) onAbort();
  else parent.addEventListener("abort", onAbort, { once: true });
  arm();
  return {
    signal: controller.signal,
    touch: arm,
    done: () => {
      clearTimeout(timer);
      parent.removeEventListener("abort", onAbort);
    },
  };
}

/**
 * Downloads the backup file to `file` with its presigned link, hashing it on
 * the way. A dropped connection resumes where it stopped (HTTP Range); an
 * expired link is swapped for a fresh one from the app. Drops don't count
 * against it while the file keeps growing; only an outage longer than
 * RETRY_WINDOW_MS ends it. Returns the SHA-256.
 */
export async function downloadFile(options: { api: Api; job: Pick<RestoreJobSpec, "id" | "artifact" | "download">; file: string; reporter: Reporter }) {
  const { api, job, file, reporter } = options;
  const size = job.artifact.size;
  let url = job.download.url;
  let hash = createHash("sha256");
  let written = 0;
  /** The furthest it got: a server that always starts over isn't progress. */
  let furthest = 0;
  let lastProgress = Date.now();
  let refusals = 0;
  const handle = await open(file, "w", 0o600);
  reporter.progress(0, size);

  const renew = async () => {
    url = (await api.post<DownloadResponse>(`/jobs/${job.id}/download`, {}, { retries: 3, patienceMs: RETRY_WINDOW_MS })).url;
  };

  try {
    for (let attempt = 1; written < size; attempt++) {
      if (reporter.signal.aborted) throw reporter.signal.reason;
      const guard = idleGuard(reporter.signal, IDLE_MS);
      try {
        const response = await fetch(url, {
          headers: written > 0 ? { Range: `bytes=${written}-` } : {},
          signal: guard.signal,
        });
        if (response.status === 403) {
          const text = (await response.text().catch(() => "")).slice(0, 300);
          if (/expired/i.test(text)) {
            await renew();
            throw new RefusedError("the download link had expired; using a fresh one");
          }
          throw new RefusedError(`storage refused the download (HTTP 403) ${text.replace(/\s+/g, " ")}`);
        }
        if (!response.ok || !response.body) {
          throw passing(response.status) ? new Error(`HTTP ${response.status}`) : new RefusedError(`HTTP ${response.status}`);
        }
        if (written > 0 && response.status !== 206) {
          // The server sent the whole file again: start over.
          written = 0;
          hash = createHash("sha256");
          await handle.truncate(0);
        }
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          guard.touch();
          const buffer = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
          if (written + buffer.length > size) throw new RefusedError("storage sent more bytes than the backup has");
          await handle.write(buffer, 0, buffer.length, written);
          hash.update(buffer);
          written += buffer.length;
          if (written > furthest) {
            furthest = written;
            lastProgress = Date.now();
            attempt = 1;
            refusals = 0;
          }
          reporter.progress(written, size);
        }
        if (written !== size) throw new Error(`the connection ended after ${written} of ${size} bytes`);
        break;
      } catch (error) {
        if (reporter.signal.aborted) throw reporter.signal.reason;
        if (appRefused(error)) throw error;
        if (error instanceof RefusedError) refusals++;
        const patience = furthest > 0 ? RETRY_WINDOW_MS : FIRST_TRY_WINDOW_MS;
        if (refusals >= REFUSED_ATTEMPTS || Date.now() - lastProgress > patience) {
          throw new Error(`Download failed ${attempt} times at byte ${written}: ${errorMessage(error)}`);
        }
        if (worthLogging(attempt)) reporter.log("WARN", `Download: ${errorMessage(error)}; resuming at byte ${written}`);
        await pause(pauseFor(attempt), reporter.signal);
      } finally {
        guard.done();
      }
    }
  } finally {
    await handle.close();
  }
  return hash.digest("hex");
}
