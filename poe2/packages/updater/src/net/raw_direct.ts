// SPDX-License-Identifier: GPL-3.0-only
import {
  BOOTSTRAP_PRECHECK_TIMEOUT_MS,
  isRawDirectDisabled,
  POB2_MANIFEST_URL,
  RAW_DIRECT_PROBE_TIMEOUT_MS,
} from "../constants.js";
import type { HttpFetcher, HttpFetchResponse } from "./releases.js";

export interface RawDirectProbeOptions {
  readonly fetcher: HttpFetcher;
  readonly mirror: string | null;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly probeUrl?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly enabled?: boolean | undefined;
}

/**
 * Lightweight connectivity probe (`HEAD`, falling back to a 1-byte `GET` on
 * HTTP 405/501) bounded by a single shared wall-clock budget `timeoutMs`.
 */
export async function probeHeadOrRangeGet(
  fetcher: HttpFetcher,
  url: string,
  timeoutMs: number,
  options: { readonly useRangeFallback?: boolean | undefined } = {},
): Promise<HttpFetchResponse> {
  const started = Date.now();
  const budget = Math.max(1, timeoutMs);
  const resp = await fetcher(url, { method: "HEAD", timeoutMs: budget });
  if (resp.status !== 405 && resp.status !== 501) {
    return resp;
  }
  const remaining = Math.max(1, budget - (Date.now() - started));
  return fetcher(url, {
    method: "GET",
    ...(options.useRangeFallback === true ? { headers: { Range: "bytes=0-0" } } : {}),
    timeoutMs: remaining,
  });
}

/**
 * Probe whether `raw.githubusercontent.com` is directly reachable when a mirror
 * is configured. Returning `true` lets the caller route high-fanout raw engine
 * file requests directly (avoiding public mirror HTTP 429) while keeping
 * `github.com` release downloads on the configured mirror.
 *
 * Never throws; returns `false` on timeout, non-2xx/3xx status, or explicit opt-out.
 */
export async function probeRawDirectReachability(options: RawDirectProbeOptions): Promise<boolean> {
  if (options.mirror === null) {
    return false;
  }
  const env = options.env ?? process.env;
  if (options.enabled === false || isRawDirectDisabled(env)) {
    return false;
  }
  const probeUrl = options.probeUrl ?? POB2_MANIFEST_URL;
  const timeoutMs = Math.min(
    Math.max(100, options.timeoutMs ?? RAW_DIRECT_PROBE_TIMEOUT_MS),
    BOOTSTRAP_PRECHECK_TIMEOUT_MS,
  );
  try {
    const resp = await probeHeadOrRangeGet(options.fetcher, probeUrl, timeoutMs, {
      useRangeFallback: true,
    });
    return resp.status >= 200 && resp.status < 400;
  } catch {
    return false;
  }
}
