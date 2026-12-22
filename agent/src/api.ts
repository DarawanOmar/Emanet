import { AGENT_API_PREFIX, type ApiError } from "../../lib/agent-protocol";
import { AGENT_VERSION } from "./version";
import { errorMessage, log, sleep } from "./log";

/** A refusal from the app (4xx), or a failure that outlasted the retries. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

/**
 * Calls the app's agent API. Network errors and 5xx replies are retried with
 * a pause: `retries` times, and for at least `patienceMs` while the app can't
 * be reached at all.
 */
export class Api {
  constructor(
    readonly url: string,
    private readonly token?: string,
  ) {}

  async post<T>(path: string, body: unknown = {}, options: { retries?: number; timeoutMs?: number; patienceMs?: number } = {}): Promise<T> {
    const retries = options.retries ?? 4;
    let lastError: unknown;
    const started = Date.now();
    const waitLonger = () => !(lastError instanceof AppError) && Date.now() - started < (options.patienceMs ?? 0);
    for (let attempt = 0; attempt <= retries || waitLonger(); attempt++) {
      if (attempt > 0) await sleep(Math.min(30_000, 1500 * 2 ** Math.min(attempt - 1, 5)));
      try {
        const response = await fetch(`${this.url}${AGENT_API_PREFIX}${path}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": `emanet-agent/${AGENT_VERSION}`,
            ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
        });
        const text = await response.text();
        const data = text ? (JSON.parse(text) as unknown) : {};
        if (response.ok) return data as T;
        const problem = data as Partial<ApiError>;
        const error = new AppError(problem.message ?? `HTTP ${response.status}`, response.status, problem.error ?? "http");
        if (response.status < 500 && response.status !== 429) throw error;
        lastError = error;
      } catch (error) {
        if (error instanceof AppError && error.status < 500 && error.status !== 429) throw error;
        lastError = error;
        if (attempt < retries || (waitLonger() && attempt % 10 === 0)) log("WARN", `${path}: ${errorMessage(error)}; trying again`);
      }
    }
    if (lastError instanceof AppError) throw lastError;
    throw new AppError(`Could not reach the app: ${errorMessage(lastError)}`, 0, "network");
  }
}
