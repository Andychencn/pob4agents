import {
  type EnvelopeMeta,
  type ErrorCategory,
  type ErrorCode,
  type ErrorDetail,
  type ErrorEnvelope,
  SCHEMA_VERSION,
} from "@pob4agents/schema";

export const EXIT_CODES = {
  OK: 0,
  INVALID_ARGS: 1,
  USAGE: 2,
  ENGINE_UNAVAILABLE: 5,
  INTERNAL: 10,
} as const;

export interface AppErrorOptions {
  readonly exitCode?: number;
  readonly hint?: string;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly category: ErrorCategory;
  readonly exitCode: number;
  readonly hint: string | undefined;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(
    code: ErrorCode,
    category: ErrorCategory,
    message: string,
    options: AppErrorOptions = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "AppError";
    this.code = code;
    this.category = category;
    this.exitCode = options.exitCode ?? EXIT_CODES.INVALID_ARGS;
    this.hint = options.hint;
    this.details = options.details;
  }

  toErrorDetail(): ErrorDetail {
    const detail: ErrorDetail = {
      code: this.code,
      category: this.category,
      message: this.message,
      exitCode: this.exitCode,
    };
    if (this.hint !== undefined) {
      detail.hint = this.hint;
    }
    if (this.details !== undefined) {
      detail.details = { ...this.details };
    }
    return detail;
  }

  toErrorEnvelope(command: string, durationMs?: number): ErrorEnvelope {
    const meta: EnvelopeMeta = {
      schemaVersion: SCHEMA_VERSION,
      tool: "pob2",
      command,
    };
    if (durationMs !== undefined) {
      meta.durationMs = durationMs;
    }
    return {
      ok: false,
      error: this.toErrorDetail(),
      meta,
    };
  }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }
  const message = err instanceof Error ? err.message : String(err);
  return new AppError("POE2-INTERNAL-ERROR", "InternalError", message, {
    exitCode: EXIT_CODES.INTERNAL,
    cause: err,
  });
}
