import type { CompleteRequest, CompleteResponse, Stage, UploadRequest, UploadResponse } from "../../lib/agent-protocol";
import type { Api } from "./api";
import { bytes } from "./log";
import type { Reporter } from "./reporter";
import { FIRST_TRY_WINDOW_MS, RETRY_WINDOW_MS } from "./retry";
import { uploadParts, uploadResumable } from "./upload";

/**
 * Uploads a finished backup file to one storage and has the app check it.
 * `more`: another storage follows, so the app keeps the run open.
 */
export async function sendFile(options: {
  api: Api;
  jobId: string;
  file: string;
  request: UploadRequest;
  more: boolean;
  reporter: Reporter;
  enter: (stage: Stage) => void;
}): Promise<CompleteResponse> {
  const { api, jobId, file, request, more, reporter, enter } = options;
  const { size, partSize, partMd5s: md5s, storageId } = request;
  enter("TRANSFER");
  await reporter.flush(true);
  const askForUpload = (patienceMs: number) => api.post<UploadResponse>(`/jobs/${jobId}/upload`, request, { retries: 3, patienceMs });
  const upload = await askForUpload(FIRST_TRY_WINDOW_MS);
  const started = Date.now();
  const renew = () => askForUpload(RETRY_WINDOW_MS);
  let parts: CompleteRequest["parts"] = [];
  if (upload.resumable) await uploadResumable({ file, size, pieceSize: partSize, url: upload.resumable.url, renew, reporter });
  else parts = await uploadParts({ file, size, partSize, md5s, upload, renew, reporter });
  const seconds = Math.max(1, (Date.now() - started) / 1000);
  reporter.log("INFO", `Uploaded ${bytes(size)} in ${Math.round(seconds)} s (${bytes(size / seconds)}/s).`);

  enter("VERIFY");
  await reporter.flush(true);
  const done: CompleteRequest = { parts, storageId, ...(more ? { more } : {}) };
  return api.post<CompleteResponse>(`/jobs/${jobId}/complete`, done, { retries: 2, timeoutMs: 120_000, patienceMs: RETRY_WINDOW_MS });
}
