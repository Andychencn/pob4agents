import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import type { Readable, Writable } from "node:stream";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import type { EngineLaunchSpec } from "./engine_command.js";
import { isRecord, readString, validatePoe2XmlRoot, validateRpcMethod } from "./guards.js";

export const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
export const LONG_RPC_TIMEOUT_MS = 35_000;
export const MAX_STDERR_TAIL = 100;

export const LONG_RPC_METHODS: ReadonlySet<string> = new Set([
  "node_power",
  "gem_search",
  "import_code",
]);

export interface BridgeChildProcess extends EventEmitter {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  readonly pid?: number | undefined;
  readonly exitCode: number | null;
  readonly killed: boolean;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export type BridgeChildSpawner = (spec: EngineLaunchSpec) => BridgeChildProcess;

export interface BridgeClientOptions {
  readonly slotName?: string | undefined;
  readonly engineDir: string;
  readonly dataDir?: string | undefined;
  readonly runtimeDir: string;
  readonly luaDir?: string | undefined;
  readonly assetsDir?: string | undefined;
  readonly lang?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly execPath?: string | undefined;
  readonly cliEntryArgs?: readonly string[] | undefined;
  readonly startupTimeoutMs?: number | undefined;
  readonly defaultTimeoutMs?: number | undefined;
  readonly maxRecoveryTries?: number | undefined;
  readonly skipVersionProbe?: boolean | undefined;
  readonly spawnChild?: BridgeChildSpawner | undefined;
  readonly launchSpecOverride?: EngineLaunchSpec | undefined;
}

export interface BatchCallItem {
  readonly method: string;
  readonly params?: Readonly<Record<string, unknown>> | undefined;
}

export interface PendingRpc {
  readonly method: string;
  readonly resolve: (val: Record<string, unknown>) => void;
  readonly reject: (error: AppError) => void;
  readonly timer: NodeJS.Timeout;
}

export function defaultSpawnChild(spec: EngineLaunchSpec): BridgeChildProcess {
  // Windows: windowsHide: true with detached: false -> hidden CREATE_NO_WINDOW only.
  return spawn(spec.exe, [...spec.args], {
    cwd: spec.cwd,
    env: spec.env,
    detached: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
}

export function formatRpcErrorMessage(errorField: unknown): string {
  if (isRecord(errorField)) {
    const msg = readString(errorField, "message");
    if (msg) {
      return msg;
    }
    return JSON.stringify(errorField);
  }
  if (typeof errorField === "string" && errorField.length > 0) {
    return errorField;
  }
  return "Unknown PoB2 bridge error";
}

export function drainNdjsonLines(
  buffer: string,
  chunk: Buffer | string,
  onLine: (line: string) => void,
): string {
  let acc = buffer + (typeof chunk === "string" ? chunk : chunk.toString("utf8"));
  let newlineIdx = acc.indexOf("\n");
  while (newlineIdx >= 0) {
    const line = acc.slice(0, newlineIdx).replace(/\r$/, "").trim();
    acc = acc.slice(newlineIdx + 1);
    if (line.length > 0) {
      onLine(line);
    }
    newlineIdx = acc.indexOf("\n");
  }
  return acc;
}

export function appendStderrLines(
  tail: string[],
  chunk: Buffer | string,
  maxLines = MAX_STDERR_TAIL,
): void {
  const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length > 0) {
      tail.push(trimmed);
      if (tail.length > maxLines) {
        tail.shift();
      }
    }
  }
}

export function validateBatchCalls(calls: readonly BatchCallItem[]): boolean {
  let isReplacing = false;
  for (const item of calls) {
    validateRpcMethod(item.method);
    const params = item.params ?? {};
    if (item.method === "import_code") {
      const code = readString(params, "code");
      if (code) {
        validatePoe2XmlRoot(code);
      }
      isReplacing = true;
    } else if (item.method === "load_xml") {
      const xml = readString(params, "xml");
      if (xml) {
        validatePoe2XmlRoot(xml);
      }
      isReplacing = true;
    } else if (item.method === "new_build") {
      isReplacing = true;
    }
  }
  return isReplacing;
}

export function toBridgeAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return new AppError("POE2-BRIDGE-ERROR", "BridgeError", msg, {
    exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
    cause: error,
  });
}

export function makePipeBridgeError(message: string, cause?: unknown): AppError {
  return new AppError("POE2-BRIDGE-ERROR", "BridgeError", message, {
    exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
    cause,
    details: { pipeError: true },
  });
}
