// SPDX-License-Identifier: GPL-3.0-only
import { AppError, type BridgeTransport, EXIT_CODES, isRecord } from "@pob4agents/core";
import {
  type BatchCallItem,
  MAX_UNDO_STEPS,
  parseNumericOrNull,
  type SnapshotWorker,
} from "@pob4agents/lua-bridge";
import type { BuildVersionStampOptions } from "./version_stamp.js";

export interface SlotHistoryDepths {
  readonly undoDepth: number;
  readonly redoDepth: number;
}

export interface SlotHistoryAdapter {
  readonly slotName: string;
  getCommittedCode(): string | null;
  recordCommit(beforeCode: string | null, afterCode: string | null): void;
  undo(currentCode: string): string | null;
  redo(currentCode: string): string | null;
  getDepths(): SlotHistoryDepths;
  getRevision(): number;
}

export interface AnalyzerWorker extends SnapshotWorker {
  readonly pobVersion?: string | undefined;
  readonly engineDir?: string | undefined;
  readonly slotHistory?: SlotHistoryAdapter | undefined;
  getEngineDiagnostics?(): Promise<Record<string, unknown>>;
}

export interface TransportAdapterOptions {
  readonly slotName?: string | undefined;
  readonly caps?: Readonly<Record<string, unknown>> | undefined;
  readonly pobVersion?: string | undefined;
  readonly engineDir?: string | undefined;
  readonly lastGoodCode?: string | null | undefined;
  readonly hasLoadedBuild?: boolean | undefined;
  readonly slotHistory?: SlotHistoryAdapter | undefined;
}

export function createInMemorySlotHistory(
  slotName = "main",
  initialCode: string | null = null,
): SlotHistoryAdapter {
  let committed: string | null = initialCode;
  const undoStack: string[] = [];
  const redoStack: string[] = [];
  let rev = 0;

  return {
    slotName,
    getCommittedCode() {
      return committed;
    },
    recordCommit(beforeCode, afterCode) {
      const changed = beforeCode !== afterCode;
      if (beforeCode && changed) {
        undoStack.push(beforeCode);
        if (undoStack.length > MAX_UNDO_STEPS) {
          undoStack.splice(0, undoStack.length - MAX_UNDO_STEPS);
        }
      }
      if (changed) {
        redoStack.length = 0;
        rev += 1;
      }
      committed = afterCode || null;
    },
    undo(currentCode) {
      const target = undoStack.pop();
      if (target === undefined) {
        return null;
      }
      redoStack.push(currentCode);
      if (redoStack.length > MAX_UNDO_STEPS) {
        redoStack.splice(0, redoStack.length - MAX_UNDO_STEPS);
      }
      committed = target;
      rev += 1;
      return target;
    },
    redo(currentCode) {
      const target = redoStack.pop();
      if (target === undefined) {
        return null;
      }
      undoStack.push(currentCode);
      if (undoStack.length > MAX_UNDO_STEPS) {
        undoStack.splice(0, undoStack.length - MAX_UNDO_STEPS);
      }
      committed = target;
      rev += 1;
      return target;
    },
    getDepths() {
      return { undoDepth: undoStack.length, redoDepth: redoStack.length };
    },
    getRevision() {
      return rev;
    },
  };
}

export function isAnalyzerWorker(value: AnalyzerWorker | BridgeTransport): value is AnalyzerWorker {
  return (
    typeof value === "object" &&
    value !== null &&
    "call" in value &&
    typeof value.call === "function" &&
    "getCaps" in value &&
    typeof value.getCaps === "function"
  );
}

export function createTransportWorkerAdapter(
  transport: BridgeTransport,
  options: TransportAdapterOptions = {},
): AnalyzerWorker {
  const slotName = (options.slotName ?? "main").trim() || "main";
  const caps: Record<string, unknown> = { ...(options.caps ?? { cowSnapshot: true }) };
  let reqSeq = 0;
  let alive = true;
  let generation = 1;

  const worker: AnalyzerWorker = {
    slotName,
    lastGoodCode: options.lastGoodCode ?? null,
    hasLoadedBuild: options.hasLoadedBuild ?? true,
    pobVersion: options.pobVersion,
    engineDir: options.engineDir,
    slotHistory: options.slotHistory,
    isAlive() {
      return alive;
    },
    getGeneration() {
      return generation;
    },
    getRequestCount() {
      return reqSeq;
    },
    getCaps() {
      return caps;
    },
    async call(method, params = {}, timeoutMs) {
      reqSeq += 1;
      const reqId = `an_${reqSeq}`;
      const res = await transport.request({
        id: reqId,
        method,
        params,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });
      if (!res.ok) {
        if (res.error.category === "BridgeError" || res.error.category === "EngineUnavailable") {
          alive = false;
          generation += 1;
        }
        throw res.error;
      }
      alive = true;
      const raw = res.value.result;
      if (isRecord(raw)) {
        return raw;
      }
      return { value: raw };
    },
    async callBatch(calls: readonly BatchCallItem[], timeoutMs?: number) {
      const out: Array<Record<string, unknown>> = [];
      for (const item of calls) {
        out.push(await worker.call(item.method, item.params ?? {}, timeoutMs));
      }
      return out;
    },
    async getEngineDiagnostics() {
      return worker.call("get_engine_diagnostics", {});
    },
  };

  return worker;
}

export function ensureAnalyzerWorker(
  workerOrTransport: AnalyzerWorker | BridgeTransport,
  options?: TransportAdapterOptions,
): AnalyzerWorker {
  if (isAnalyzerWorker(workerOrTransport)) {
    return workerOrTransport;
  }
  return createTransportWorkerAdapter(workerOrTransport, options);
}

export function readRecord(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): Record<string, unknown> {
  const val = obj[key];
  return isRecord(val) ? val : {};
}

export function readOptionalRecord(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): Record<string, unknown> | undefined {
  const val = obj[key];
  return isRecord(val) ? val : undefined;
}

export function readRecordArray(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): Array<Record<string, unknown>> {
  const raw = obj[key];
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Array<Record<string, unknown>> = [];
  for (const item of raw) {
    if (isRecord(item)) {
      out.push(item);
    }
  }
  return out;
}

export function readStringArray(obj: Readonly<Record<string, unknown>>, key: string): string[] {
  const raw = obj[key];
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim().length > 0) {
      out.push(item);
    }
  }
  return out;
}

export function readNumberArray(obj: Readonly<Record<string, unknown>>, key: string): number[] {
  const raw = obj[key];
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: number[] = [];
  for (const item of raw) {
    const parsed = parseNumericOrNull(item);
    if (parsed !== null && Number.isFinite(parsed)) {
      out.push(parsed);
    }
  }
  return out;
}

export function readFiniteNumber(
  obj: Readonly<Record<string, unknown>>,
  key: string,
  fallback = 0,
): number {
  const parsed = parseNumericOrNull(obj[key]);
  return parsed !== null && Number.isFinite(parsed) ? parsed : fallback;
}

export function readInteger(
  obj: Readonly<Record<string, unknown>>,
  key: string,
  fallback: number,
): number {
  const parsed = parseNumericOrNull(obj[key]);
  return parsed !== null && Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}

export function roundTo(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function pctDelta(delta: number, base: number, decimals = 1): number {
  if (!Number.isFinite(delta) || !Number.isFinite(base)) {
    return 0;
  }
  if (Math.abs(base) <= 1e-6) {
    return Math.abs(delta) <= 1e-6 ? 0 : 100;
  }
  return roundTo((delta / Math.abs(base)) * 100, decimals);
}

/** `get_build_info`, or `{}` when the call fails, so a read command still answers. */
export async function fetchBuildInfoOrEmpty(
  worker: AnalyzerWorker,
): Promise<Readonly<Record<string, unknown>>> {
  try {
    return await worker.call("get_build_info", {});
  } catch {
    return {};
  }
}

/** Version-stamp options from the worker and the build info it reported. */
export function workerStampOptions(
  worker: AnalyzerWorker,
  buildInfo: Readonly<Record<string, unknown>>,
): BuildVersionStampOptions {
  const treeVersion = buildInfo.treeVersion;
  return {
    pob2Version: resolveWorkerPobVersion(worker),
    treeVersion:
      typeof treeVersion === "string" && treeVersion.length > 0 ? treeVersion : undefined,
  };
}

export function resolveWorkerPobVersion(worker: AnalyzerWorker): string | undefined {
  if (typeof worker.pobVersion === "string" && worker.pobVersion.trim().length > 0) {
    return worker.pobVersion.trim();
  }
  const capsVer = worker.getCaps().pobVersion;
  return typeof capsVer === "string" && capsVer.trim().length > 0 ? capsVer.trim() : undefined;
}

export function makeNoOpError(
  message: string,
  details?: Readonly<Record<string, unknown>>,
): AppError {
  return new AppError("POE2-NO-OP", "NoOp", message, {
    exitCode: EXIT_CODES.INVALID_ARGS,
    ...(details !== undefined ? { details } : {}),
  });
}
