// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { MAX_DOWNLOAD_CONCURRENCY, MIN_DOWNLOAD_CONCURRENCY } from "../constants.js";
import { toNetworkUpdateError, UpdateAppError } from "../errors.js";
import type { HttpFetcher, HttpFetchInit, HttpFetchResponse } from "./releases.js";
import { isSignatureVerificationError } from "./signature.js";

export const DEFAULT_MAX_DOWNLOAD_ATTEMPTS = 5;
export const DEFAULT_BACKOFF_BASE_MS = 500;
export const DEFAULT_BACKOFF_MAX_MS = 15_000;
export const DEFAULT_MAX_RETRY_AFTER_MS = 30_000;

const RATE_LIMIT_STATUSES: ReadonlySet<number> = new Set([429, 503]);
const TRANSIENT_SERVER_STATUSES: ReadonlySet<number> = new Set([500, 502, 504]);

export type SleepFn = (ms: number) => Promise<void>;

export function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Parse an HTTP `Retry-After` header (RFC 9110 delta-seconds or HTTP-date) into
 * milliseconds, clamped to `[0, maxMs]` so hostile/broken values cannot hang.
 */
export function parseRetryAfterMs(
  headerValue: string | undefined,
  options: {
    readonly nowMs?: number | undefined;
    readonly maxMs?: number | undefined;
  } = {},
): number | null {
  if (headerValue === undefined) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const maxMs = Math.max(0, options.maxMs ?? DEFAULT_MAX_RETRY_AFTER_MS);
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(secs)) {
      return maxMs;
    }
    return Math.min(maxMs, Math.max(0, secs * 1000));
  }
  const targetMs = Date.parse(trimmed);
  if (Number.isNaN(targetMs)) {
    return null;
  }
  const nowMs = options.nowMs ?? Date.now();
  return Math.min(maxMs, Math.max(0, targetMs - nowMs));
}

/**
 * Bounded exponential backoff with jitter (`[0.5x, 1.0x]`) for retries without
 * an explicit `Retry-After` header.
 */
export function computeBackoffMs(
  attempt: number,
  options: {
    readonly baseMs?: number | undefined;
    readonly maxMs?: number | undefined;
    readonly random?: (() => number) | undefined;
  } = {},
): number {
  const baseMs = Math.max(0, options.baseMs ?? DEFAULT_BACKOFF_BASE_MS);
  const maxMs = Math.max(baseMs, options.maxMs ?? DEFAULT_BACKOFF_MAX_MS);
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  const rawRand = options.random ? options.random() : Math.random();
  const unit = Number.isFinite(rawRand) ? Math.min(1, Math.max(0, rawRand)) : 0.5;
  return Math.round(exp * (0.5 + 0.5 * unit));
}

export interface ConcurrencyPermit {
  readonly generation: number;
  release(): void;
}

/**
 * Shared adaptive concurrency limiter for bulk engine downloads.
 * Starts at `initialLimit` (default 12), steps down to `4` on the first
 * rate-limit wave and down to `2` on sustained rate-limiting, while also
 * honoring a shared cooldown window from `Retry-After` / backoff.
 */
export class AdaptiveConcurrencyLimiter {
  private currentLimit: number;
  private activeCount = 0;
  private generation = 0;
  private pauseUntilMs = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly sleep: SleepFn;
  private readonly now: () => number;

  constructor(
    initialLimit: number,
    options: {
      readonly sleep?: SleepFn | undefined;
      readonly now?: (() => number) | undefined;
    } = {},
  ) {
    const clamped = Math.min(
      MAX_DOWNLOAD_CONCURRENCY,
      Math.max(MIN_DOWNLOAD_CONCURRENCY, Math.floor(initialLimit)),
    );
    this.currentLimit = Number.isFinite(clamped) ? clamped : 12;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? (() => Date.now());
  }

  get limit(): number {
    return this.currentLimit;
  }

  get active(): number {
    return this.activeCount;
  }

  async acquire(): Promise<ConcurrencyPermit> {
    while (true) {
      const waitPause = this.pauseUntilMs - this.now();
      if (waitPause > 0) {
        await this.sleep(waitPause);
        continue;
      }
      if (this.activeCount < this.currentLimit) {
        this.activeCount += 1;
        const permitGen = this.generation;
        let released = false;
        return {
          generation: permitGen,
          release: () => {
            if (released) {
              return;
            }
            released = true;
            this.activeCount = Math.max(0, this.activeCount - 1);
            this.drainWaiters();
          },
        };
      }
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
  }

  onRateLimited(permitGeneration: number, pauseMs: number): void {
    if (pauseMs > 0) {
      this.pauseUntilMs = Math.max(this.pauseUntilMs, this.now() + pauseMs);
    }
    if (permitGeneration !== this.generation) {
      return;
    }
    const nextLimit = this.currentLimit > 4 ? 4 : Math.min(this.currentLimit, 2);
    if (nextLimit < this.currentLimit) {
      this.currentLimit = nextLimit;
      this.generation += 1;
    }
  }

  private drainWaiters(): void {
    while (this.activeCount < this.currentLimit && this.waiters.length > 0) {
      const wake = this.waiters.shift();
      wake?.();
    }
  }
}

export interface FetchWithRetryOptions {
  readonly fetcher: HttpFetcher;
  readonly label: string;
  readonly limiter?: AdaptiveConcurrencyLimiter | undefined;
  readonly maxAttempts?: number | undefined;
  readonly baseBackoffMs?: number | undefined;
  readonly maxBackoffMs?: number | undefined;
  readonly maxRetryAfterMs?: number | undefined;
  readonly sleep?: SleepFn | undefined;
  readonly random?: (() => number) | undefined;
  readonly now?: (() => number) | undefined;
}

function isNonRetryableAppError(err: unknown): boolean {
  if (isSignatureVerificationError(err)) {
    return true;
  }
  return err instanceof AppError && err.code === "POE2-INVALID-ARGS";
}

/**
 * Execute an HTTP download with bounded retries, HTTP 429/503 `Retry-After`
 * parsing, adaptive concurrency step-down, and unified network error mapping.
 */
export async function fetchWithRetry(
  url: string,
  init: HttpFetchInit,
  options: FetchWithRetryOptions,
): Promise<HttpFetchResponse> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_DOWNLOAD_ATTEMPTS);
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  let lastErr: unknown = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const permit = options.limiter ? await options.limiter.acquire() : null;
    let resp: HttpFetchResponse;
    try {
      resp = await options.fetcher(url, init);
    } catch (err) {
      permit?.release();
      if (isNonRetryableAppError(err)) {
        throw err;
      }
      const wrapped = toNetworkUpdateError(err, {
        label: options.label,
        url,
        ...(init.timeoutMs !== undefined ? { timeoutMs: init.timeoutMs } : {}),
        ...(init.idleTimeoutMs !== undefined ? { idleTimeoutMs: init.idleTimeoutMs } : {}),
      });
      lastErr = wrapped;
      if (attempt + 1 >= maxAttempts) {
        throw wrapped;
      }
      const delayMs = computeBackoffMs(attempt, {
        baseMs: options.baseBackoffMs,
        maxMs: options.maxBackoffMs,
        random: options.random,
      });
      await sleep(delayMs);
      continue;
    }

    permit?.release();

    if (resp.status === 200) {
      return resp;
    }

    if (RATE_LIMIT_STATUSES.has(resp.status)) {
      const retryAfterMs = parseRetryAfterMs(resp.headers["retry-after"], {
        nowMs: now(),
        maxMs: options.maxRetryAfterMs,
      });
      const delayMs =
        retryAfterMs ??
        computeBackoffMs(attempt, {
          baseMs: options.baseBackoffMs,
          maxMs: options.maxBackoffMs,
          random: options.random,
        });
      if (permit !== null) {
        options.limiter?.onRateLimited(permit.generation, delayMs);
      }
      const rateErr = new UpdateAppError(
        resp.status === 429 ? "POE2-RATE-LIMITED" : "POE2-UPDATE-ERROR",
        `Failed to download '${options.label}' (HTTP ${resp.status}).`,
        {
          exitCode: EXIT_CODES.INVALID_ARGS,
          hint: "Upstream mirror or host is rate-limiting downloads. Retry to resume from .staging or lower POB2_DOWNLOAD_CONCURRENCY.",
          details: {
            networkError: true,
            status: resp.status,
            attempts: attempt + 1,
          },
        },
      );
      lastErr = rateErr;
      if (attempt + 1 >= maxAttempts) {
        throw rateErr;
      }
      await sleep(delayMs);
      continue;
    }

    if (TRANSIENT_SERVER_STATUSES.has(resp.status)) {
      const transientErr = new UpdateAppError(
        "POE2-UPDATE-ERROR",
        `Failed to download '${options.label}' (HTTP ${resp.status}).`,
        {
          exitCode: EXIT_CODES.INVALID_ARGS,
          details: { networkError: true, status: resp.status, attempts: attempt + 1 },
        },
      );
      lastErr = transientErr;
      if (attempt + 1 >= maxAttempts) {
        throw transientErr;
      }
      const delayMs = computeBackoffMs(attempt, {
        baseMs: options.baseBackoffMs,
        maxMs: options.maxBackoffMs,
        random: options.random,
      });
      await sleep(delayMs);
      continue;
    }

    throw new UpdateAppError(
      "POE2-UPDATE-ERROR",
      `Failed to download '${options.label}' (HTTP ${resp.status}).`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        details: { networkError: true, status: resp.status },
      },
    );
  }

  throw toNetworkUpdateError(lastErr ?? new Error(`Failed to download '${options.label}'.`), {
    label: options.label,
    url,
  });
}
