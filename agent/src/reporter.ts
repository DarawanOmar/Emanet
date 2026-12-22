import { HEARTBEAT_MS, JOB_KEEPALIVE_MS, type EventsResponse, type Level, type LogLine, type Stage } from "../../lib/agent-protocol";
import { AppError, type Api } from "./api";
import { errorMessage, log, sleep } from "./log";

const FLUSH_MS = 2_000;

/**
 * Sends a job's stage, progress and log to the app every couple of seconds
 * (and a keepalive when there's nothing new), and turns the app's "cancel"
 * reply into an abort signal the job's steps listen to.
 */
export class Reporter {
  readonly abort = new AbortController();
  /** A restore has changed something: stopping the agent waits until that's complete or undone. */
  mustFinish = false;
  /** The agent is being stopped. */
  stopping = false;
  private stage: Stage | undefined;
  private bytesDone: number | undefined;
  private bytesTotal: number | null | undefined;
  private logs: LogLine[] = [];
  private dirty = false;
  private lastSent = 0;
  private sending: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly api: Api,
    private readonly jobId: string,
  ) {}

  get signal() {
    return this.abort.signal;
  }

  start() {
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref?.();
  }

  setStage(stage: Stage) {
    this.stage = stage;
    this.dirty = true;
  }

  progress(done: number, total: number | null) {
    this.bytesDone = done;
    this.bytesTotal = total;
    this.dirty = true;
  }

  log(level: Level, message: string) {
    log(level, `[job ${this.jobId.slice(-8)}] ${message}`);
    this.logs.push({ level, message, stage: this.stage });
    this.dirty = true;
  }

  /** Waits, but not once the agent is being stopped. */
  async sleepUnlessStopping(ms: number) {
    for (const end = Date.now() + ms; Date.now() < end && !this.stopping; ) await sleep(Math.min(250, ms));
  }

  /** Sends what's new; at most one request at a time. */
  flush(force = false): Promise<void> {
    if (this.sending) return this.sending;
    const keepalive = Date.now() - this.lastSent > Math.min(JOB_KEEPALIVE_MS, HEARTBEAT_MS);
    if (!force && !this.dirty && !keepalive) return Promise.resolve();
    const logs = this.logs;
    this.logs = [];
    this.dirty = false;
    const body = { stage: this.stage, bytesDone: this.bytesDone, bytesTotal: this.bytesTotal, logs };
    this.sending = this.api
      .post<EventsResponse>(`/jobs/${this.jobId}/events`, body, { retries: 1, timeoutMs: 20_000 })
      .then((reply) => {
        this.lastSent = Date.now();
        if (reply.cancel && !this.abort.signal.aborted) this.abort.abort(new CanceledError());
      })
      .catch((error) => {
        // Keep the lines for the next try; a job that no longer exists is stopped.
        this.logs = [...logs, ...this.logs];
        this.dirty = true;
        if (error instanceof AppError && error.status === 404) this.abort.abort(new CanceledError());
        else log("WARN", `Could not report progress: ${errorMessage(error)}`);
      })
      .finally(() => {
        this.sending = null;
      });
    return this.sending;
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.flush(true);
  }
}

/** The owner cancelled the job (or the app no longer has it). */
export class CanceledError extends Error {
  constructor() {
    super("Cancelled.");
  }
}

/** A failure where trying again won't help until something is fixed (a missing folder, a wrong password…). */
export class SetupError extends Error {}
