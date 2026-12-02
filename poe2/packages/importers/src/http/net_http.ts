// SPDX-License-Identifier: GPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import tls from "node:tls";
import zlib from "node:zlib";
import { AppError, EXIT_CODES, redactSecrets } from "@pob4agents/core";
import {
  redactProxyUrl,
  resolveCacheDir,
  resolveProxy,
  USER_AGENT,
  validateProxyUrl,
} from "@pob4agents/updater";
import { isRecord, readOptionalNumber } from "../shared/guards.js";

export interface HttpRequestSpec {
  readonly method: "GET" | "POST";
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly body?: string | Uint8Array | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxBytes?: number | undefined;
}

export interface HttpResponsePayload {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer;
}

export type HttpTransport = (req: HttpRequestSpec) => Promise<HttpResponsePayload>;

export interface NetHttpClientOptions {
  readonly transport?: HttpTransport | undefined;
  readonly proxy?: string | null | undefined;
  readonly offline?: boolean | undefined;
  readonly cacheDir?: string | undefined;
  readonly defaultTimeoutMs?: number | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly extraSecretsToRedact?: readonly string[] | undefined;
}

export interface CachedJsonResult<T = unknown> {
  readonly data: T;
  readonly fromCache: boolean;
  readonly stale: boolean;
  readonly staleReason?: string | undefined;
  readonly cachedAtMs: number;
}

export function isOfflineEnv(env: Readonly<NodeJS.ProcessEnv> = process.env): boolean {
  const raw = (env.POB2_OFFLINE ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "::1" || parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

function normalizeHeaders(raw: http.IncomingHttpHeaders): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string") {
      out[k.toLowerCase()] = v;
    } else if (Array.isArray(v)) {
      out[k.toLowerCase()] = v.join(", ");
    }
  }
  return out;
}

function decompressBody(raw: Buffer, contentEncoding: string | undefined): Buffer {
  const enc = (contentEncoding ?? "").trim().toLowerCase();
  if (enc === "" || enc === "identity") {
    return raw;
  }
  if (enc === "gzip") {
    return zlib.gunzipSync(raw);
  }
  if (enc === "deflate") {
    return zlib.inflateSync(raw);
  }
  if (enc === "br") {
    return zlib.brotliDecompressSync(raw);
  }
  return raw;
}

function buildProxyAuthHeader(proxyUrl: URL): Record<string, string> {
  if (proxyUrl.username === "" && proxyUrl.password === "") {
    return {};
  }
  const user = decodeURIComponent(proxyUrl.username);
  const pass = decodeURIComponent(proxyUrl.password);
  const token = Buffer.from(`${user}:${pass}`, "utf8").toString("base64");
  return { "Proxy-Authorization": `Basic ${token}` };
}

function dispatchHttpRequest(
  reqOpts: http.RequestOptions,
  useHttps: boolean,
  bodyBuf: Buffer | undefined,
  maxBytes: number,
  timeoutMs: number,
  resolve: (value: HttpResponsePayload) => void,
  reject: (reason?: unknown) => void,
): void {
  const mod = useHttps ? https : http;
  const clientReq = mod.request(reqOpts, (res) => {
    const chunks: Buffer[] = [];
    let total = 0;
    res.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      total += buf.length;
      if (total > maxBytes) {
        res.destroy(new Error(`Response exceeded max size (${maxBytes} bytes).`));
        return;
      }
      chunks.push(buf);
    });
    res.on("end", () => {
      const normHeaders = normalizeHeaders(res.headers);
      try {
        const decoded = decompressBody(Buffer.concat(chunks), normHeaders["content-encoding"]);
        resolve({ status: res.statusCode ?? 0, headers: normHeaders, body: decoded });
      } catch (err) {
        reject(err);
      }
    });
    res.on("error", reject);
  });
  clientReq.on("timeout", () => {
    clientReq.destroy(new Error(`HTTP request timed out after ${timeoutMs}ms`));
  });
  clientReq.on("error", reject);
  if (bodyBuf !== undefined) {
    clientReq.write(bodyBuf);
  }
  clientReq.end();
}

export function shouldBypassProxy(
  rawUrl: string,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): boolean {
  if (isLoopbackUrl(rawUrl)) {
    return true;
  }
  const noProxyRaw = (env.NO_PROXY ?? env.no_proxy ?? "").trim();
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
    if (entry === "*") {
      return true;
    }
    if (entry === host || entry === hostPort) {
      return true;
    }
    const bare = entry.startsWith(".") ? entry.slice(1) : entry;
    if (bare.length > 0 && (host === bare || host.endsWith(`.${bare}`))) {
      return true;
    }
  }
  return false;
}

export function createNodeHttpTransport(
  proxyUrl: string | null = null,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): HttpTransport {
  const parsedProxy = proxyUrl !== null ? new URL(proxyUrl) : null;
  return (req: HttpRequestSpec): Promise<HttpResponsePayload> =>
    new Promise((resolve, reject) => {
      let parsed: URL;
      try {
        parsed = new URL(req.url);
      } catch (err) {
        reject(new Error(`Invalid HTTP URL '${redactSecrets(req.url)}'`, { cause: err }));
        return;
      }
      const isHttps = parsed.protocol === "https:";
      const bodyBuf =
        req.body === undefined
          ? undefined
          : typeof req.body === "string"
            ? Buffer.from(req.body, "utf8")
            : Buffer.from(req.body);

      const headers: Record<string, string> = {
        "User-Agent": USER_AGENT,
        Accept: "application/json, text/plain;q=0.9, */*;q=0.8",
        "Accept-Encoding": "gzip, deflate",
        ...(req.headers ?? {}),
      };
      if (bodyBuf !== undefined && headers["Content-Length"] === undefined) {
        headers["Content-Length"] = String(bodyBuf.length);
      }

      const maxBytes = req.maxBytes ?? 32 * 1024 * 1024;
      const timeoutMs = req.timeoutMs ?? 15_000;
      const targetPort = parsed.port ? Number.parseInt(parsed.port, 10) : isHttps ? 443 : 80;
      const useProxy =
        parsedProxy !== null &&
        (parsedProxy.protocol === "http:" || parsedProxy.protocol === "https:") &&
        !shouldBypassProxy(req.url, env);

      if (useProxy && parsedProxy !== null) {
        const proxyIsHttps = parsedProxy.protocol === "https:";
        const proxyPort = parsedProxy.port
          ? Number.parseInt(parsedProxy.port, 10)
          : proxyIsHttps
            ? 443
            : 80;
        const proxyAuth = buildProxyAuthHeader(parsedProxy);
        if (!isHttps) {
          dispatchHttpRequest(
            {
              protocol: parsedProxy.protocol,
              hostname: parsedProxy.hostname,
              port: proxyPort,
              path: req.url,
              method: req.method,
              headers: { ...headers, Host: parsed.host, ...proxyAuth },
              timeout: timeoutMs,
            },
            proxyIsHttps,
            bodyBuf,
            maxBytes,
            timeoutMs,
            resolve,
            reject,
          );
          return;
        }
        const connectMod = proxyIsHttps ? https : http;
        const connectReq = connectMod.request({
          hostname: parsedProxy.hostname,
          port: proxyPort,
          method: "CONNECT",
          path: `${parsed.hostname}:${targetPort}`,
          headers: { Host: `${parsed.hostname}:${targetPort}`, ...proxyAuth },
          timeout: timeoutMs,
        });
        connectReq.on("connect", (proxyRes, socket) => {
          if (proxyRes.statusCode !== 200) {
            socket.destroy();
            reject(
              new Error(
                `HTTP proxy CONNECT via ${redactProxyUrl(proxyUrl ?? "")} failed with status ${proxyRes.statusCode ?? 0}`,
              ),
            );
            return;
          }
          const tlsSocket = tls.connect({ socket, servername: parsed.hostname });
          dispatchHttpRequest(
            {
              protocol: "https:",
              hostname: parsed.hostname,
              port: targetPort,
              path: `${parsed.pathname}${parsed.search}`,
              method: req.method,
              headers,
              timeout: timeoutMs,
              createConnection: () => tlsSocket,
            },
            true,
            bodyBuf,
            maxBytes,
            timeoutMs,
            resolve,
            reject,
          );
        });
        connectReq.on("timeout", () => {
          connectReq.destroy(new Error(`HTTP proxy CONNECT timed out after ${timeoutMs}ms`));
        });
        connectReq.on("error", reject);
        connectReq.end();
        return;
      }

      dispatchHttpRequest(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: targetPort,
          path: `${parsed.pathname}${parsed.search}`,
          method: req.method,
          headers,
          timeout: timeoutMs,
        },
        isHttps,
        bodyBuf,
        maxBytes,
        timeoutMs,
        resolve,
        reject,
      );
    });
}

export function writeFileAtomic(filePath: string, data: Buffer | string): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, data);
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure.
    }
    throw err;
  }
}

interface DiskCacheEnvelope {
  readonly cachedAtMs: number;
  readonly payload: unknown;
}

function readDiskCacheEnvelope(filePath: string): DiskCacheEnvelope | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    const rawBuf = fs.readFileSync(filePath);
    const text = filePath.endsWith(".gz")
      ? zlib.gunzipSync(rawBuf).toString("utf8")
      : rawBuf.toString("utf8");
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed)) {
      return null;
    }
    const cachedAtMs = readOptionalNumber(parsed, "cachedAtMs");
    if (cachedAtMs === undefined || !("payload" in parsed)) {
      return null;
    }
    return { cachedAtMs, payload: parsed.payload };
  } catch {
    return null;
  }
}

function writeDiskCacheEnvelope(filePath: string, payload: unknown, cachedAtMs: number): void {
  const json = JSON.stringify({ cachedAtMs, payload });
  const data = filePath.endsWith(".gz") ? zlib.gzipSync(Buffer.from(json, "utf8")) : json;
  writeFileAtomic(filePath, data);
}

export function isTransientHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Unified L1 `net_http` client with `POB2_OFFLINE`, `POB2_PROXY`, atomic disk caching,
 * stale-on-transient-error fallback, and safe credential redaction.
 */
export class NetHttpClient {
  readonly offline: boolean;
  readonly proxy: string | null;
  readonly cacheDir: string;
  private readonly defaultTimeoutMs: number;
  private readonly transport: HttpTransport;
  private readonly extraSecrets: readonly string[];

  constructor(options: NetHttpClientOptions = {}) {
    const env = options.env ?? process.env;
    this.offline = options.offline ?? isOfflineEnv(env);
    const rawProxy = resolveProxy(options.proxy, env);
    this.proxy = rawProxy !== null ? validateProxyUrl(rawProxy) : null;
    this.cacheDir = options.cacheDir ?? resolveCacheDir(undefined, env);
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 15_000;
    this.transport = options.transport ?? createNodeHttpTransport(this.proxy, env);
    const proxySecretTokens: string[] = [];
    if (this.proxy !== null) {
      try {
        const pu = new URL(this.proxy);
        if (pu.password.length > 0) {
          proxySecretTokens.push(pu.password, decodeURIComponent(pu.password));
        }
      } catch {
        // Ignore parse failure; already validated above.
      }
    }
    this.extraSecrets = [...(options.extraSecretsToRedact ?? []), ...proxySecretTokens];
  }

  redact(text: string): string {
    return redactSecrets(text, this.extraSecrets);
  }

  async request(req: HttpRequestSpec): Promise<HttpResponsePayload> {
    if (this.offline && !isLoopbackUrl(req.url)) {
      throw new AppError(
        "POE2-OFFLINE-BLOCKED",
        "OfflineBlocked",
        `Network request blocked because POB2_OFFLINE is enabled: ${this.redact(req.url)}`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    try {
      return await this.transport({
        ...req,
        timeoutMs: req.timeoutMs ?? this.defaultTimeoutMs,
      });
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      const msg = this.redact(err instanceof Error ? err.message : String(err));
      throw new AppError(
        "POE2-IMPORT-ERROR",
        "ImportError",
        `HTTP ${req.method} ${this.redact(req.url)} failed: ${msg}`,
        { exitCode: EXIT_CODES.INVALID_ARGS, cause: err },
      );
    }
  }

  async getCachedJson(options: {
    readonly url: string;
    readonly cacheKey: string;
    readonly ttlMs: number;
    readonly gzipCache?: boolean | undefined;
    readonly forceRefresh?: boolean | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
    readonly timeoutMs?: number | undefined;
    readonly nowMs?: number | undefined;
  }): Promise<CachedJsonResult> {
    const nowMs = options.nowMs ?? Date.now();
    const ext = options.gzipCache === true ? ".json.gz" : ".json";
    const safeKey = options.cacheKey.replace(/[^a-zA-Z0-9._-]+/g, "_");
    const filePath = path.join(this.cacheDir, "http", `${safeKey}${ext}`);
    const existing = readDiskCacheEnvelope(filePath);

    if (
      existing !== null &&
      options.forceRefresh !== true &&
      nowMs - existing.cachedAtMs <= options.ttlMs
    ) {
      return {
        data: existing.payload,
        fromCache: true,
        stale: false,
        cachedAtMs: existing.cachedAtMs,
      };
    }

    if (this.offline && !isLoopbackUrl(options.url)) {
      if (existing !== null) {
        return {
          data: existing.payload,
          fromCache: true,
          stale: true,
          staleReason: "offline_mode",
          cachedAtMs: existing.cachedAtMs,
        };
      }
      throw new AppError(
        "POE2-OFFLINE-BLOCKED",
        "OfflineBlocked",
        `Offline mode blocked uncached request: ${this.redact(options.url)}`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }

    try {
      const resp = await this.request({
        method: "GET",
        url: options.url,
        headers: options.headers,
        timeoutMs: options.timeoutMs,
      });
      if (resp.status >= 200 && resp.status < 300) {
        const payload: unknown = JSON.parse(resp.body.toString("utf8"));
        try {
          writeDiskCacheEnvelope(filePath, payload, nowMs);
        } catch {
          // Best-effort cache write (read-only dir should not fail request).
        }
        return { data: payload, fromCache: false, stale: false, cachedAtMs: nowMs };
      }
      if (existing !== null && isTransientHttpStatus(resp.status)) {
        return {
          data: existing.payload,
          fromCache: true,
          stale: true,
          staleReason: `http_${resp.status}`,
          cachedAtMs: existing.cachedAtMs,
        };
      }
      throw new AppError(
        "POE2-IMPORT-ERROR",
        "ImportError",
        `HTTP ${resp.status} fetching ${this.redact(options.url)}`,
        { exitCode: EXIT_CODES.INVALID_ARGS, details: { status: resp.status } },
      );
    } catch (err) {
      if (existing !== null) {
        const reason = err instanceof Error ? this.redact(err.message) : "transient_error";
        return {
          data: existing.payload,
          fromCache: true,
          stale: true,
          staleReason: reason,
          cachedAtMs: existing.cachedAtMs,
        };
      }
      throw err;
    }
  }
}

export function createNetHttpClient(options: NetHttpClientOptions = {}): NetHttpClient {
  return new NetHttpClient(options);
}
