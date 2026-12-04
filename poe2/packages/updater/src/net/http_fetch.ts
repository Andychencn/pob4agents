// SPDX-License-Identifier: GPL-3.0-only
import http from "node:http";
import https from "node:https";
import { boundLongTokens, EXIT_CODES, redactUrlCredentials } from "@pob4agents/core";
import {
  METADATA_FETCH_TIMEOUT_MS,
  resolveProxy,
  USER_AGENT,
  validateProxyUrl,
} from "../constants.js";
import { toNetworkUpdateError, UpdateAppError } from "../errors.js";
import { createProxyAgents, PROXY_TUNNEL_SIGNAL, type ProxyAgents } from "./proxy_agents.js";
import type { HttpFetcher, HttpFetchInit, HttpFetchResponse } from "./releases.js";

const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

/** Plain-HTTP loopback targets (local mirrors and test servers) never use a proxy. */
export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Whether `rawUrl` skips the proxy: loopback, or a `NO_PROXY` / `no_proxy` entry. */
export function shouldBypassProxy(
  rawUrl: string,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): boolean {
  if (isLoopbackUrl(rawUrl)) {
    return true;
  }
  // An empty NO_PROXY still lets no_proxy apply, as in curl.
  const noProxyRaw = (env.NO_PROXY?.trim() || env.no_proxy?.trim()) ?? "";
  if (noProxyRaw.length === 0) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  const hostPort = `${host}:${port}`;
  for (const rawEntry of noProxyRaw.split(",")) {
    const entry = rawEntry.trim().toLowerCase();
    if (entry.length === 0) {
      continue;
    }
    if (entry === "*" || entry === host || entry === hostPort) {
      return true;
    }
    const bare = entry.startsWith(".") ? entry.slice(1) : entry;
    if (bare.length > 0 && (host === bare || host.endsWith(`.${bare}`))) {
      return true;
    }
  }
  return false;
}

function headersOf(raw: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") {
      out[key.toLowerCase()] = value;
    } else if (Array.isArray(value)) {
      out[key.toLowerCase()] = value.join(", ");
    }
  }
  return out;
}

function safeDisplayUrl(rawUrl: string): string {
  return boundLongTokens(redactUrlCredentials(rawUrl));
}

function makeTimeoutUpdateError(
  kind: "timeout" | "idle_timeout",
  ms: number,
  rawUrl: string,
  cause?: unknown,
): UpdateAppError {
  const safeUrl = safeDisplayUrl(rawUrl);
  const message =
    kind === "idle_timeout"
      ? `Idle read timed out after ${ms} ms fetching ${safeUrl}.`
      : `Timed out after ${ms} ms fetching ${safeUrl}.`;
  return new UpdateAppError("POE2-UPDATE-ERROR", message, {
    exitCode: EXIT_CODES.INVALID_ARGS,
    cause,
    hint: "Slow or stalled network connection. Retry to resume from .staging, or configure POB2_PROXY / POB2_GITHUB_MIRROR.",
    details: {
      networkError: true,
      timeout: true,
      reason: kind,
      url: safeUrl,
      ...(kind === "idle_timeout" ? { idleTimeoutMs: ms } : { timeoutMs: ms }),
    },
  });
}

interface RequestOnceTimeouts {
  readonly totalSignal: AbortSignal | null;
  readonly idleTimeoutMs: number | null;
}

function requestOnce(
  url: URL,
  init: HttpFetchInit,
  agents: ProxyAgents,
  timeouts: RequestOnceTimeouts,
): Promise<HttpFetchResponse> {
  const isHttps = url.protocol === "https:";
  if (!isHttps && url.protocol !== "http:") {
    return Promise.reject(
      new UpdateAppError(
        "POE2-UPDATE-ERROR",
        `Unsupported URL scheme '${url.protocol}' for ${safeDisplayUrl(url.href)}.`,
        { exitCode: EXIT_CODES.INVALID_ARGS, details: { networkError: true } },
      ),
    );
  }
  const mod = isHttps ? https : http;
  const method = init.method ?? "GET";
  const idleMs = timeouts.idleTimeoutMs;
  const idleController = idleMs !== null ? new AbortController() : null;
  const signal =
    idleController !== null && timeouts.totalSignal !== null
      ? AbortSignal.any([timeouts.totalSignal, idleController.signal])
      : (idleController?.signal ?? timeouts.totalSignal ?? undefined);

  return new Promise((resolve, reject) => {
    let idleTimer: NodeJS.Timeout | null = null;
    let idleTimedOut = false;
    let activeRes: http.IncomingMessage | null = null;
    let settled = false;

    const clearIdleTimer = (): void => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const cleanup = (): void => {
      clearIdleTimer();
      signal?.removeEventListener("abort", onAbort);
    };

    const finishResolve = (resp: HttpFetchResponse): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(resp);
    };

    const finishReject = (err: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(err);
    };

    const armIdleTimer = (): void => {
      if (settled || idleMs === null || idleController === null) {
        return;
      }
      clearIdleTimer();
      idleTimer = setTimeout(() => {
        idleTimedOut = true;
        idleController.abort(makeTimeoutUpdateError("idle_timeout", idleMs, url.href));
      }, idleMs);
    };

    // Rejects on abort in any socket state: a proxy can accept CONNECT and then stall the TLS
    // handshake, which neither the tunnel timeout nor the request's signal handling ends.
    const onAbort = (): void => {
      req.destroy();
      activeRes?.destroy();
      const reason =
        idleTimedOut && idleMs !== null
          ? makeTimeoutUpdateError("idle_timeout", idleMs, url.href)
          : signal?.reason;
      finishReject(reason);
    };

    const options = {
      method,
      agent: isHttps ? agents.https : agents.http,
      // Hashes and signatures cover the stored bytes, so never accept a
      // content coding a mirror might apply on the fly.
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Encoding": "identity",
        ...(init.headers ?? {}),
      },
      ...(signal !== undefined ? { signal, [PROXY_TUNNEL_SIGNAL]: signal } : {}),
    };
    const req = mod.request(url, options, (res) => {
      activeRes = res;
      // Response headers arrived: reset the idle-read window for body streaming.
      armIdleTimer();
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        if (chunk.length > 0) {
          armIdleTimer();
        }
        chunks.push(chunk);
      });
      res.on("error", finishReject);
      res.on("end", () => {
        finishResolve({
          status: res.statusCode ?? 0,
          url: url.href,
          headers: headersOf(res.headers),
          body: new Uint8Array(Buffer.concat(chunks)),
        });
      });
      res.on("close", () => {
        if (!settled && !res.complete) {
          finishReject(
            new Error(
              `Response stream closed prematurely while fetching ${safeDisplayUrl(url.href)}.`,
            ),
          );
        }
      });
    });
    req.on("error", finishReject);
    req.on("close", cleanup);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    // Arm the connect/headers idle timer only after `mod.request(...)` has returned `req`.
    armIdleTimer();
    req.end();
  });
}

/**
 * The updater's HTTP client: node:http(s) through Node's own agent proxy, so a
 * `--proxy` / `POB2_PROXY` (http:// or https://, already validated by the
 * caller) carries every release, manifest and zip download. Redirects are
 * followed unless `redirect: "manual"`; `timeoutMs` bounds the whole chain,
 * while `idleTimeoutMs` resets on every received chunk for slow large downloads.
 */
export function createHttpFetcher(
  options: {
    readonly proxy?: string | null | undefined;
    readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  } = {},
): HttpFetcher {
  const env = options.env ?? process.env;
  const proxy = options.proxy ?? null;
  const direct: ProxyAgents = { http: http.globalAgent, https: https.globalAgent };
  const proxied: ProxyAgents | null = proxy === null ? null : createProxyAgents(proxy);

  return async (rawUrl: string, init: HttpFetchInit = {}): Promise<HttpFetchResponse> => {
    const idleTimeoutMs =
      init.idleTimeoutMs !== undefined ? Math.max(1, Math.floor(init.idleTimeoutMs)) : null;
    const totalTimeoutMs =
      init.timeoutMs !== undefined
        ? Math.max(1, Math.floor(init.timeoutMs))
        : idleTimeoutMs === null
          ? METADATA_FETCH_TIMEOUT_MS
          : null;

    const totalController = totalTimeoutMs !== null ? new AbortController() : null;
    let totalTimedOut = false;
    const totalTimer =
      totalController !== null && totalTimeoutMs !== null
        ? setTimeout(() => {
            totalTimedOut = true;
            totalController.abort(new Error(`Timed out after ${totalTimeoutMs} ms`));
          }, totalTimeoutMs)
        : null;

    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch (err) {
      if (totalTimer !== null) {
        clearTimeout(totalTimer);
      }
      throw toNetworkUpdateError(err, { url: rawUrl, reason: "invalid_url" });
    }

    try {
      for (let hop = 0; ; hop += 1) {
        const agents = proxied !== null && !shouldBypassProxy(url.href, env) ? proxied : direct;
        let resp: HttpFetchResponse;
        try {
          resp = await requestOnce(url, init, agents, {
            totalSignal: totalController?.signal ?? null,
            idleTimeoutMs,
          });
        } catch (err) {
          if (err instanceof UpdateAppError) {
            throw err;
          }
          if (totalTimedOut && totalTimeoutMs !== null) {
            throw makeTimeoutUpdateError("timeout", totalTimeoutMs, url.href, err);
          }
          throw toNetworkUpdateError(err, {
            url: url.href,
            ...(totalTimeoutMs !== null ? { timeoutMs: totalTimeoutMs } : {}),
            ...(idleTimeoutMs !== null ? { idleTimeoutMs } : {}),
          });
        }
        const location = resp.headers.location;
        if (
          init.redirect === "manual" ||
          !REDIRECT_STATUSES.has(resp.status) ||
          location === undefined
        ) {
          return resp;
        }
        if (hop >= MAX_REDIRECTS) {
          throw new UpdateAppError(
            "POE2-UPDATE-ERROR",
            `Too many redirects (>${MAX_REDIRECTS}) fetching ${safeDisplayUrl(rawUrl)}.`,
            { exitCode: EXIT_CODES.INVALID_ARGS, details: { networkError: true } },
          );
        }
        url = new URL(location, url);
      }
    } finally {
      if (totalTimer !== null) {
        clearTimeout(totalTimer);
      }
    }
  };
}

/**
 * The caller's fetcher, or the updater's own one through the effective proxy
 * (`proxy`, then `POB2_PROXY` / `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY`).
 * An invalid or unsupported proxy URL throws `POE2-INVALID-ARGS`.
 */
export function resolveHttpFetcher(options: {
  readonly fetcher?: HttpFetcher | undefined;
  readonly proxy?: string | null | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
}): HttpFetcher {
  if (options.fetcher !== undefined) {
    return options.fetcher;
  }
  const env = options.env ?? process.env;
  const raw = resolveProxy(options.proxy, env);
  return createHttpFetcher({ proxy: raw === null ? null : validateProxyUrl(raw), env });
}
