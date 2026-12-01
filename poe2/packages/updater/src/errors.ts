// SPDX-License-Identifier: GPL-3.0-only
import { AppError, type AppErrorOptions, EXIT_CODES } from "@pob4agents/core";
import { isRecord, resolveSchemaErrorCode } from "@pob4agents/lua-bridge";
import type { ErrorCode } from "@pob4agents/schema";

export const BOOTSTRAP_NO_CUSTOM_SCRIPT_WARNING =
  "Do NOT write custom download scripts or fabricate/recompute SHA1 manifests.";

export type UpdaterContractCode =
  | "POE2-RUNTIME-DIR-PERMISSION"
  | "POE2-BOOTSTRAP-PRECHECK-FAILED"
  | ErrorCode;

const URL_USERINFO_RE = /:\/\/[^/@\s"'<>]+@/g;
const COOKIE_SECRET_RE =
  /\b(POESESSID|POE_CN_SESSID|cf_clearance)=("[^"\r\n]*"|'[^'\r\n]*'|[^;\s"'<>]+)/gi;
const AUTH_HEADER_RE =
  /(\b(?:Authorization|Proxy-Authorization|X-PoB2?-Token)["']?\s*[:=]\s*["']?)(?:(?:Bearer|Basic|Token)\s+)?[^\s,;"'<>}]+/gi;
const BEARER_RE = /\bBearer\s+[^\s,;"'<>]+/gi;
const PERM_ERR_CODES: ReadonlySet<string> = new Set(["EACCES", "EPERM", "EROFS"]);
const PERM_MSG_RE =
  /(?:\bEACCES\b|\bEPERM\b|\bEROFS\b|WinError\s*5\b|Errno\s*13\b|access is denied|permission denied)/i;

/**
 * Safely redact credentials in URLs/proxies (e.g. `http://user:pass@host:notaport` ->
 * `http://***@host:notaport`). NEVER calls bare `new URL()` so malformed ports (`:notaport`,
 * `:99999`) never throw TypeError during error reporting (#TG-TS2).
 */
export function redactProxyUrl(raw: string): string {
  if (raw.length === 0) {
    return "";
  }
  const regexRedacted = raw.replace(URL_USERINFO_RE, "://***@");
  try {
    const parsed = new URL(raw);
    if (parsed.username.length > 0 || parsed.password.length > 0) {
      return regexRedacted;
    }
    return regexRedacted;
  } catch {
    return regexRedacted;
  }
}

export function redactUpdaterSecrets(text: string): string {
  if (text.length === 0) {
    return "";
  }
  let cleaned = redactProxyUrl(text);
  cleaned = cleaned.replace(AUTH_HEADER_RE, "$1<REDACTED>");
  cleaned = cleaned.replace(BEARER_RE, "Bearer <REDACTED>");
  cleaned = cleaned.replace(COOKIE_SECRET_RE, "$1=<REDACTED>");
  return cleaned;
}

export function isPermissionError(err: unknown): boolean {
  if (isRecord(err)) {
    const code = err.code;
    if (typeof code === "string" && PERM_ERR_CODES.has(code)) {
      return true;
    }
    const errno = err.errno;
    if (errno === -13 || errno === 13 || errno === -4048 || errno === 5) {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return PERM_MSG_RE.test(msg);
}

export class UpdateAppError extends AppError {
  readonly contractCode: UpdaterContractCode;

  constructor(
    contractCode: UpdaterContractCode,
    message: string,
    options: AppErrorOptions = {},
    fallbackCode: ErrorCode = "POE2-UPDATE-ERROR",
  ) {
    const resolved = resolveSchemaErrorCode(contractCode, fallbackCode);
    const safeMessage = redactUpdaterSecrets(message);
    const safeHint = options.hint !== undefined ? redactUpdaterSecrets(options.hint) : undefined;
    super(resolved, "UpdateError", safeMessage, {
      ...options,
      ...(safeHint !== undefined ? { hint: safeHint } : {}),
      details: { ...(options.details ?? {}), contractCode },
    });
    this.name = "UpdateAppError";
    this.contractCode = contractCode;
  }
}

export class EngineGateError extends UpdateAppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super("POE2-UPDATE-ERROR", message, {
      exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
      ...options,
    });
    this.name = "EngineGateError";
  }
}

export class EngineLockError extends UpdateAppError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super("POE2-UPDATE-ERROR", message, {
      exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
      ...options,
    });
    this.name = "EngineLockError";
  }
}

export class EngineBusyError extends EngineLockError {
  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, options);
    this.name = "EngineBusyError";
  }
}

export function createRuntimeDirPermissionError(
  targetPath: string,
  cause?: unknown,
): UpdateAppError {
  const rawErr = cause instanceof Error ? cause.message : cause !== undefined ? String(cause) : "";
  const safeDetail = redactUpdaterSecrets(rawErr);
  const hint =
    "Set POB2_RUNTIME_DIR=<workspace-writable-dir> (for example, POB2_RUNTIME_DIR=./.runtime/poe2 inside your writable workspace) and retry.";
  const msg =
    `Cannot create or write PoE2 runtime directory '${targetPath}' due to sandbox/OS permissions` +
    `${safeDetail ? ` (${safeDetail})` : ""}. ${hint}`;
  return new UpdateAppError("POE2-RUNTIME-DIR-PERMISSION", msg, {
    exitCode: EXIT_CODES.INVALID_ARGS,
    hint,
    cause,
    details: {
      targetPath,
      envVar: "POB2_RUNTIME_DIR",
      recommendedFix: "POB2_RUNTIME_DIR=<workspace-writable-dir>",
    },
  });
}

export function createBootstrapPrecheckError(
  detail: string,
  context: {
    readonly url?: string | undefined;
    readonly proxy?: string | undefined;
    readonly source?: string | undefined;
    readonly mirror?: string | undefined;
    readonly timeoutMs?: number | undefined;
    readonly cause?: unknown;
  } = {},
): UpdateAppError {
  const safeDetail = redactUpdaterSecrets(detail);
  const safeProxy = context.proxy ? redactProxyUrl(context.proxy) : undefined;
  const safeUrl = context.url ? redactProxyUrl(context.url) : undefined;
  const hint =
    "Configure POB2_PROXY=<http(s)://host:port>, switch to POB2_SOURCE=gitcode or POB2_GITHUB_MIRROR=<mirror-prefix>, " +
    `or install offline with --from-dir <local-engine-dir>. ${BOOTSTRAP_NO_CUSTOM_SCRIPT_WARNING}`;
  const msg = `PoB2 bootstrap connectivity precheck failed${safeUrl ? ` for ${safeUrl}` : ""}: ${safeDetail}. ${hint}`;
  return new UpdateAppError("POE2-BOOTSTRAP-PRECHECK-FAILED", msg, {
    exitCode: EXIT_CODES.INVALID_ARGS,
    hint,
    cause: context.cause,
    details: {
      ...(safeUrl !== undefined ? { url: safeUrl } : {}),
      ...(safeProxy !== undefined ? { proxy: safeProxy } : {}),
      ...(context.source !== undefined ? { source: context.source } : {}),
      ...(context.mirror !== undefined ? { mirror: redactProxyUrl(context.mirror) } : {}),
      ...(context.timeoutMs !== undefined ? { timeoutMs: context.timeoutMs } : {}),
      prohibition: BOOTSTRAP_NO_CUSTOM_SCRIPT_WARNING,
    },
  });
}
