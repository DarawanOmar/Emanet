import type { ArtifactStatus, JobStatus } from "@/lib/generated/prisma/enums";
import type { Dict } from "@/lib/i18n/dictionaries/en";
import type { ServerStatus } from "@/lib/server/servers";
import { Pill, type Tone } from "@/components/parts";

const SERVER_TONE: Record<ServerStatus, Tone> = {
  never: "neutral",
  online: "pos",
  offline: "warn",
  revoked: "neg",
};

/** A server's connection state as a pill. */
export function ServerStatusPill({ t, status }: { t: Dict; status: ServerStatus }) {
  return <Pill tone={SERVER_TONE[status]}>{t.servers.status[status]}</Pill>;
}

export const JOB_TONE: Record<JobStatus, Tone> = {
  QUEUED: "neutral",
  RUNNING: "live",
  SUCCEEDED: "pos",
  FAILED: "neg",
  CANCELED: "warn",
};

/** A run's state; a running one being stopped says so. */
export function JobStatusPill({ t, status, stopping = false }: { t: Dict; status: JobStatus; stopping?: boolean }) {
  return <Pill tone={JOB_TONE[status]}>{stopping && status === "RUNNING" ? t.jobs.stopping : t.jobs.status[status]}</Pill>;
}

const ARTIFACT_TONE: Record<ArtifactStatus, Tone> = {
  UPLOADING: "live",
  VERIFIED: "pos",
  MISMATCH: "neg",
  MISSING: "neg",
  DELETED: "neutral",
};

export function ArtifactStatusPill({ t, status }: { t: Dict; status: ArtifactStatus }) {
  return <Pill tone={ARTIFACT_TONE[status]}>{t.jobs.artifactStatus[status]}</Pill>;
}
