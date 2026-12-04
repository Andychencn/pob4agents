// SPDX-License-Identifier: GPL-3.0-only
import {
  AppError,
  type AppErrorOptions,
  boundLongTokens,
  EXIT_CODES,
  echoArg,
  echoText,
  echoUrl,
  isRecord,
  redactSecrets,
  redactUrlCredentials,
} from "@pob4agents/core";
import { resolveSchemaErrorCode } from "@pob4agents/lua-bridge";
import type { ErrorCategory, ErrorCode } from "@pob4agents/schema";

export const BOOTSTRAP_NO_CUSTOM_SCRIPT_WARNING =
  "Do NOT write custom download scripts or fabricate/recompute SHA1 manifests.";

export type UpdaterContractCode =
  | "POE2-RUNTIME-DIR-PERMISSION"
  | "POE2-BOOTSTRAP-PRECHECK-FAILED"
  | ErrorCode;

const PERM_ERR_CODES: ReadonlySet<string> = new Set(["EACCES", "EPERM", "EROFS"]);
const PERM_MSG_RE =
  /(?:\bEACCES\b|\bEPERM\b|\bEROFS\b|WinError\s*5\b|Errno\s*13\b|access is denied|permission denied)/i;
const TIMEOUT_ERR_NAMES: ReadonlySet<string> = new Set(["TimeoutError", "AbortError"]);
const TIMEOUT_ERR_CODES: ReadonlySet<string> = new Set([
  "ABORT_ERR",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);
const TIMEOUT_MSG_RE = /\b(?:timed?\s*out|timeout|aborted|stalled)\b/i;
const NETWORK_TYPE_ERROR_CODE_RE =
  /^(?:ERR_INVALID_URL|UND_ERR_[A-Z0-9_]+|ERR_SOCKET_[A-Z0-9_]+|ERR_TLS_[A-Z0-9_]+|ERR_HTTP_[A-Z0-9_]+|E[A-Z0-9_]{2,})$/;
const NETWORK_TYPE_ERROR_MSG_RE =
  /\b(?:fetch failed|invalid url|network|socket|tls|dns|econn\w*|etimedout|enotfound|eai_again|epipe)\b/i;

function hasNetworkTypeErrorHint(err: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  while (cur !== undefined && cur !== null && !seen.has(cur)) {
    seen.add(cur);
    if (
      isRecord(cur) &&
      typeof cur.code === "string" &&
      NETWORK_TYPE_ERROR_CODE_RE.test(cur.code)
    ) {
      return true;
    }
    const msg = cur instanceof Error ? cur.message : typeof cur === "string" ? cur : "";
    if (msg.length > 0 && NETWORK_TYPE_ERROR_MSG_RE.test(msg)) {
      return true;
    }
    cur = cur instanceof Error ? cur.cause : isRecord(cur) ? cur.cause : undefined;
  }
  return false;
}

/**
 * Identify genuine JS programming bugs that must NEVER be masked as retryable
 * network errors (they propagate untouched so the CLI reports POE2-INTERNAL-ERROR).
 */
export function isProgrammingError(err: unknown): boolean {
  if (
    err instanceof ReferenceError ||
    err instanceof SyntaxError ||
    err instanceof RangeError ||
    err instanceof EvalError ||
    err instanceof URIError
  ) {
    return true;
  }
  if (err instanceof TypeError) {
    return !hasNetworkTypeErrorHint(err);
  }
  return false;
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

export function isTimeoutOrAbortError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  while (cur !== undefined && cur !== null && !seen.has(cur)) {
    seen.add(cur);
    if (cur instanceof Error && TIMEOUT_ERR_NAMES.has(cur.name)) {
      return true;
    }
    if (isRecord(cur)) {
      if (typeof cur.name === "string" && TIMEOUT_ERR_NAMES.has(cur.name)) {
        return true;
      }
      if (typeof cur.code === "string" && TIMEOUT_ERR_CODES.has(cur.code)) {
        return true;
      }
    }
    const msg = cur instanceof Error ? cur.message : typeof cur === "string" ? cur : "";
    if (msg.length > 0 && TIMEOUT_MSG_RE.test(msg)) {
      return true;
    }
    cur = cur instanceof Error ? cur.cause : isRecord(cur) ? cur.cause : undefined;
  }
  return false;
}

function categoryForContractCode(contractCode: UpdaterContractCode): ErrorCategory {
  if (contractCode === "POE2-RATE-LIMITED") {
    return "RateLimited";
  }
  return "UpdateError";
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
    const safeMessage = redactSecrets(message);
    const safeHint = options.hint !== undefined ? redactSecrets(options.hint) : undefined;
    super(resolved, categoryForContractCode(contractCode), safeMessage, {
      ...options,
      ...(safeHint !== undefined ? { hint: safeHint } : {}),
      details: { ...(options.details ?? {}), contractCode },
    });
    this.name = "UpdateAppError";
    this.contractCode = contractCode;
  }
}

export function toNetworkUpdateError(
  err: unknown,
  context: {
    readonly label?: string | undefined;
    readonly url?: string | undefined;
    readonly reason?: string | undefined;
    readonly timeoutMs?: number | undefined;
    readonly idleTimeoutMs?: number | undefined;
  } = {},
): AppError {
  if (isProgrammingError(err)) {
    throw err;
  }
  if (err instanceof AppError) {
    return err;
  }
  const timeout = isTimeoutOrAbortError(err);
  const rawDetail = err instanceof Error ? err.message : String(err);
  const safeDetail = boundLongTokens(redactSecrets(rawDetail || "network request failed"));
  const safeUrl = context.url ? echoUrl(redactUrlCredentials(context.url)) : undefined;
  const target = context.label
    ? `'${echoArg(context.label)}'`
    : safeUrl !== undefined
      ? safeUrl
      : "upstream";
  const prefix = timeout
    ? `Network timeout downloading ${target}`
    : `Network error downloading ${target}`;
  const msg = safeDetail.length > 0 ? `${prefix}: ${safeDetail}` : `${prefix}.`;
  return new UpdateAppError("POE2-UPDATE-ERROR", msg, {
    exitCode: EXIT_CODES.INVALID_ARGS,
    cause: err,
    hint: "Check connectivity, proxy (POB2_PROXY), mirror (POB2_GITHUB_MIRROR), or retry to resume from .staging.",
    details: {
      networkError: true,
      timeout,
      reason: context.reason ?? (timeout ? "timeout" : "network_error"),
      ...(safeUrl !== undefined ? { url: safeUrl } : {}),
      ...(context.timeoutMs !== undefined ? { timeoutMs: context.timeoutMs } : {}),
      ...(context.idleTimeoutMs !== undefined ? { idleTimeoutMs: context.idleTimeoutMs } : {}),
    },
  });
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
  const safeDetail = redactSecrets(rawErr);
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
  // A mirror is user input, so the URL built from it and a DNS error naming its host are too.
  const safeDetail = boundLongTokens(redactSecrets(detail));
  const safeProxy = context.proxy ? echoText(redactUrlCredentials(context.proxy)) : undefined;
  const safeUrl = context.url ? boundLongTokens(redactUrlCredentials(context.url)) : undefined;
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
      ...(context.source !== undefined ? { source: echoArg(context.source) } : {}),
      ...(context.mirror !== undefined
        ? { mirror: echoText(redactUrlCredentials(context.mirror)) }
        : {}),
      ...(context.timeoutMs !== undefined ? { timeoutMs: context.timeoutMs } : {}),
      prohibition: BOOTSTRAP_NO_CUSTOM_SCRIPT_WARNING,
    },
  });
}
