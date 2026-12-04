// SPDX-License-Identifier: GPL-3.0-only
import {
  BOOTSTRAP_PRECHECK_TIMEOUT_MS,
  isRawDirectDisabled,
  POB2_MANIFEST_URL,
  RAW_DIRECT_PROBE_TIMEOUT_MS,
} from "../constants.js";
import type { HttpFetcher } from "./releases.js";

export interface RawDirectProbeOptions {
  readonly fetcher: HttpFetcher;
  readonly mirror: string | null;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly probeUrl?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly enabled?: boolean | undefined;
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
    let resp = await options.fetcher(probeUrl, { method: "HEAD", timeoutMs });
    if (resp.status === 405 || resp.status === 501) {
      resp = await options.fetcher(probeUrl, {
        method: "GET",
        headers: { Range: "bytes=0-0" },
        timeoutMs,
      });
    }
    return resp.status >= 200 && resp.status < 400;
  } catch {
    return false;
  }
}
