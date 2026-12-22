import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { CompleteRequest, UploadResponse } from "@/lib/agent-protocol";
import type { StorageConnection } from "@/lib/generated/prisma/client";
import { openSecret, sealSecret } from "@/lib/server/crypto";
import { closeSession, driveLook, driveRemove, DriveError, newFileId, openSession, SESSION_SECONDS, sessionAlive } from "@/lib/server/drive";
import { clientFor, isGone, keepsVersions } from "@/lib/server/storage";

/**
 * Backup files in storage, the same way for an S3 bucket and for Google
 * Drive: start an upload, tell the agent where to send it, finish it, look
 * at a file, delete it.
 */

/** Presigned part URLs work this long; the agent asks again for fresh ones if needed. */
const PRESIGN_SECONDS = 12 * 60 * 60;

/** How a backup's file is found again (columns of Artifact). */
export type StoredFile = { objectKey: string; versionId: string | null; uploadId: string | null };

export type NewFile = { objectKey: string; size: number; sha256: string; format: string; jobId: string; policyId: string };

/** What storage says about a file. `etag` and `sha256` only where it has them. */
export type Seen = { size: number | null; etag: string | null; sha256: string | null; versionId: string | null };

type Targets = Pick<UploadResponse, "parts" | "resumable"> & {
  seconds: number;
  /** The upload had to be opened again: keep this one. */
  uploadId?: string;
};

export interface StorageFiles {
  begin(file: NewFile): Promise<{ uploadId: string; versionId: string | null }>;
  /** Where the agent sends the bytes. Asking again renews the links of the same upload. */
  targets(file: StoredFile & { size: bigint; jobId: string | null }, partMd5s: string[]): Promise<Targets>;
  /** Puts the upload together; the file's version id, where there is one. */
  finish(file: StoredFile, parts: CompleteRequest["parts"]): Promise<string | null>;
  /** Null: it isn't there. Throws when storage itself is the problem, so that never looks like a lost file. */
  look(file: StoredFile): Promise<Seen | null>;
  /** Deletes a file. One already gone is fine. */
  remove(file: StoredFile): Promise<void>;
  /** Drops an upload that will never be finished. */
  abort(file: StoredFile): Promise<void>;
  /** An unfinished upload may already be a whole file (Drive closes it by itself on the last byte). */
  readonly closesItself: boolean;
  close(): void;
}

export function filesFor(storage: StorageConnection, options?: { timeoutMs?: number }): StorageFiles {
  return storage.provider === "GDRIVE" ? driveFiles(storage) : s3Files(storage, options);
}

function s3Files(storage: StorageConnection, options?: { timeoutMs?: number }): StorageFiles {
  const s3 = clientFor(storage, options);
  const at = (file: Pick<StoredFile, "objectKey">) => ({ Bucket: storage.bucket, Key: file.objectKey });
  // R2 reports a version id it won't accept back: don't keep it.
  const versionOf = (reply: { VersionId?: string }) => (keepsVersions(storage.provider) ? (reply.VersionId ?? null) : null);

  return {
    closesItself: false,
    async begin(file) {
      const created = await s3.send(
        new CreateMultipartUploadCommand({
          ...at(file),
          ContentType: "application/octet-stream",
          Metadata: { sha256: file.sha256, job: file.jobId, policy: file.policyId, format: file.format },
        }),
      );
      if (!created.UploadId) throw new Error("Storage did not return an upload id.");
      return { uploadId: created.UploadId, versionId: null };
    },
    async targets(file, partMd5s) {
      const parts = await Promise.all(
        partMd5s.map(async (md5, index) => ({
          partNumber: index + 1,
          url: await getSignedUrl(
            s3,
            new UploadPartCommand({ ...at(file), UploadId: file.uploadId!, PartNumber: index + 1, ContentMD5: md5 }),
            // Content-MD5 is signed: a part with other bytes, or without the header, is refused.
            { expiresIn: PRESIGN_SECONDS, signableHeaders: new Set(["content-md5"]) },
          ),
        })),
      );
      return { parts, seconds: PRESIGN_SECONDS };
    },
    async finish(file, parts) {
      const completed = await s3.send(
        new CompleteMultipartUploadCommand({
          ...at(file),
          UploadId: file.uploadId!,
          MultipartUpload: { Parts: parts.map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })) },
        }),
      );
      return versionOf(completed);
    },
    async look(file) {
      try {
        const head = await s3.send(new HeadObjectCommand({ ...at(file), VersionId: file.versionId ?? undefined }));
        return {
          size: head.ContentLength ?? null,
          etag: (head.ETag ?? "").replaceAll('"', "") || null,
          sha256: null,
          versionId: versionOf(head),
        };
      } catch (error) {
        if (await isGone(s3, storage.bucket, error)) return null;
        throw error;
      }
    },
    async remove(file) {
      try {
        await s3.send(new DeleteObjectCommand({ ...at(file), VersionId: file.versionId ?? undefined }));
      } catch (error) {
        if (!(await isGone(s3, storage.bucket, error))) throw error;
      }
    },
    async abort(file) {
      await s3.send(new AbortMultipartUploadCommand({ ...at(file), UploadId: file.uploadId! }));
    },
    close: () => s3.destroy(),
  };
}

/** "shop-server/shop-db/2026…sql.gz.enc" → "shop-server-shop-db-2026…sql.gz.enc": all in one folder, and still telling. */
const driveName = (objectKey: string) => objectKey.split("/").filter(Boolean).join("-");

function driveFiles(storage: StorageConnection): StorageFiles {
  const idOf = (file: StoredFile) => {
    if (!file.versionId) throw new DriveError("this backup has no file id.");
    return file.versionId;
  };
  const open = (file: { objectKey: string; size: number; jobId?: string }, id: string) =>
    openSession(storage, { id, name: driveName(file.objectKey), size: file.size, jobId: file.jobId });

  const files: StorageFiles = {
    closesItself: true,
    async begin(file) {
      const id = await newFileId(storage);
      return { uploadId: sealSecret(await open(file, id)), versionId: id };
    },
    async targets(file) {
      const url = openSecret(file.uploadId!);
      const size = Number(file.size);
      if (await sessionAlive(url, size)) return { parts: [], resumable: { url }, seconds: SESSION_SECONDS };
      const again = await open({ objectKey: file.objectKey, size, jobId: file.jobId ?? undefined }, idOf(file));
      return { parts: [], resumable: { url: again }, seconds: SESSION_SECONDS, uploadId: sealSecret(again) };
    },
    async finish(file) {
      // Drive finished it on the last byte: here it's only made sure of.
      if (!(await files.look(file))) throw new DriveError("the upload isn't complete.");
      return file.versionId;
    },
    async look(file) {
      const seen = await driveLook(storage, idOf(file));
      return seen && { ...seen, etag: null, versionId: file.versionId };
    },
    remove: (file) => driveRemove(storage, idOf(file)),
    async abort(file) {
      if (file.uploadId) await closeSession(openSecret(file.uploadId));
      await files.remove(file);
    },
    close: () => undefined,
  };
  return files;
}
