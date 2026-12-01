// SPDX-License-Identifier: GPL-3.0-only
import {
  type CliErrorEnvelope,
  type EnvelopeMeta,
  type ErrorCategory,
  type ErrorCode,
  type ErrorDetail,
  type ErrorEnvelope,
  GAME_ID,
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
  readonly remediation?: string;
  readonly equivalentCommand?: string;
  readonly ruleId?: string;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly category: ErrorCategory;
  readonly exitCode: number;
  readonly hint: string | undefined;
  readonly remediation: string | undefined;
  readonly equivalentCommand: string | undefined;
  readonly ruleId: string | undefined;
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
    this.remediation = options.remediation;
    this.equivalentCommand = options.equivalentCommand;
    this.ruleId = options.ruleId;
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

  toCliErrorEnvelope(): CliErrorEnvelope {
    const out: CliErrorEnvelope = {
      ok: false,
      game: GAME_ID,
      errorKind: this.category,
      code: this.code,
      error: this.message,
    };
    if (this.hint !== undefined) {
      out.hint = this.hint;
    }
    if (this.remediation !== undefined) {
      out.remediation = this.remediation;
    }
    if (this.equivalentCommand !== undefined) {
      out.equivalentCommand = this.equivalentCommand;
    }
    if (this.ruleId !== undefined) {
      out.ruleId = this.ruleId;
    }
    if (this.details !== undefined) {
      out.details = { ...this.details };
    }
    return out;
  }
}

export interface CrossGameErrorParams {
  readonly game?: "poe2" | "poe1";
  readonly detectedGame?: "poe1" | "poe2";
  readonly trigger: string;
  readonly error: string;
  readonly remediation: string;
  readonly equivalentCommand?: string | undefined;
  readonly ruleId?: string | undefined;
}

export class CrossGameError extends AppError {
  readonly game: "poe2" | "poe1";
  readonly detectedGame: "poe1" | "poe2";
  readonly trigger: string;

  constructor(params: CrossGameErrorParams) {
    const game = params.game ?? GAME_ID;
    const detectedGame = params.detectedGame ?? (game === "poe2" ? "poe1" : "poe2");
    const cliName = game === "poe2" ? "pob2" : "pob";
    const message = `[${game.toUpperCase()}-CROSS-GAME-BLOCK] Detected ${detectedGame.toUpperCase()} input in '${cliName}' (trigger: ${params.trigger}): ${params.error}`;
    super("POE2-CROSS-GAME-BLOCK", "CrossGameBlock", message, {
      exitCode: EXIT_CODES.INVALID_ARGS,
      hint: params.remediation,
      remediation: params.remediation,
      ...(params.equivalentCommand !== undefined
        ? { equivalentCommand: params.equivalentCommand }
        : {}),
      ...(params.ruleId !== undefined ? { ruleId: params.ruleId } : {}),
      details: {
        detectedGame,
        trigger: params.trigger,
      },
    });
    this.name = "CrossGameError";
    this.game = game;
    this.detectedGame = detectedGame;
    this.trigger = params.trigger;
  }
}

export interface LegacyPatchErrorParams {
  readonly trigger: string;
  readonly patchVersion: string;
  readonly error: string;
  readonly remediation: string;
  readonly equivalentCommand?: string | undefined;
  readonly ruleId?: string | undefined;
}

export class LegacyPatchError extends AppError {
  readonly trigger: string;
  readonly patchVersion: string;

  constructor(params: LegacyPatchErrorParams) {
    const message = `[POE2-PATCH-BLOCK] Removed in PoE2 ${params.patchVersion} (trigger: ${params.trigger}): ${params.error}`;
    super("POE2-LEGACY-PATCH-BLOCK", "LegacyPatchTrap", message, {
      exitCode: EXIT_CODES.INVALID_ARGS,
      hint: params.remediation,
      remediation: params.remediation,
      ...(params.equivalentCommand !== undefined
        ? { equivalentCommand: params.equivalentCommand }
        : {}),
      ...(params.ruleId !== undefined ? { ruleId: params.ruleId } : {}),
      details: {
        patchVersion: params.patchVersion,
        trigger: params.trigger,
      },
    });
    this.name = "LegacyPatchError";
    this.trigger = params.trigger;
    this.patchVersion = params.patchVersion;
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
