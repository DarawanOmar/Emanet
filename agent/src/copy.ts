import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import type { CopyJobSpec, Stage } from "../../lib/agent-protocol";
import type { Api } from "./api";
import { downloadFile } from "./download";
import { bytes, errorMessage } from "./log";
import { CanceledError, type Reporter, SetupError } from "./reporter";
import { sendFile } from "./send";
import { freeBytes } from "./system";

/** Left free on the disk besides the file. */
const SPARE_BYTES = 256 * 1024 * 1024;

/**
 * Brings a backup that is in one storage to the other: download, check the
 * SHA-256, upload. The file stays as it is (encrypted, if it was), so no
 * passphrase is needed.
 */
export async function runCopy(api: Api, job: CopyJobSpec, workDir: string, reporter: Reporter) {
  const { artifact } = job;
  const file = path.join(workDir, `emanet-${job.id}.${artifact.format}`);
  let stage: Stage = "PREPARE";
  const enter = (next: Stage) => {
    stage = next;
    reporter.setStage(next);
  };

  try {
    enter("PREPARE");
    reporter.log("INFO", `Copying the backup of "${job.policy.name}" from ${artifact.createdAt}: ${job.from} → ${job.to.name}, ${bytes(artifact.size)}.`);
    await mkdir(workDir, { recursive: true, mode: 0o700 });
    const free = await freeBytes(workDir);
    if (free !== null && free < artifact.size + SPARE_BYTES) {
      throw new SetupError(`Not enough space in ${workDir}: ${bytes(free)} free, and the backup is ${bytes(artifact.size)}. Free some, or put EMANET_WORK_DIR on a larger disk.`);
    }

    enter("TRANSFER");
    const sha256 = await downloadFile({ api, job, file, reporter });
    if (sha256 !== artifact.sha256) throw new Error(`The file in ${job.from} is damaged: its SHA-256 is ${sha256}, it should be ${artifact.sha256}. Nothing was copied.`);
    reporter.log("INFO", `Downloaded from ${job.from}; the SHA-256 matches.`);

    const { size, partSize, partMd5s, format, encrypted } = artifact;
    const request = { size, sha256, partSize, partMd5s, format, encrypted, storageId: job.to.id };
    const verified = await sendFile({ api, jobId: job.id, file, request, more: false, reporter, enter });
    await reporter.stop();
    reporter.log("INFO", `Verified by the app: ${verified.checks.join(" ")}`);
  } catch (caught) {
    const reason = reporter.signal.aborted ? reporter.signal.reason : caught;
    const canceled = reason instanceof CanceledError;
    const message = canceled ? "Cancelled by the owner." : errorMessage(reason);
    if (!canceled) reporter.log("ERROR", message);
    await reporter.stop();
    await api
      .post(`/jobs/${job.id}/fail`, { error: message, stage, canceled })
      .catch((error) => reporter.log("ERROR", `Could not report the failure: ${errorMessage(error)}`));
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
  }
}
