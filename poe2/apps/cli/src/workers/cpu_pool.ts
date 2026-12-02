// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { findUpDir, isRunningAsSea, resolveRealExecPath } from "@pob4agents/lua-bridge";
import {
  type WorkerCraftResult,
  type WorkerInitData,
  WorkerOutMsgSchema,
  type WorkerPingResult,
  type WorkerRelicResult,
  type WorkerTaskRequest,
} from "./cpu_worker_protocol.js";

export interface CpuWorkerSpec {
  readonly scriptPath: string;
  readonly execArgv: readonly string[];
}

function resolveModuleDir(): string | null {
  if (typeof __dirname === "string" && __dirname.length > 0) {
    return __dirname;
  }
  try {
    const metaUrl = import.meta.url;
    if (typeof metaUrl === "string" && metaUrl.length > 0) {
      return path.dirname(fileURLToPath(metaUrl));
    }
  } catch {
    // Fallback when bundled as CJS without import.meta.url.
  }
  return null;
}

export function resolveCpuWorkerSpec(overrideScriptPath?: string | undefined): CpuWorkerSpec {
  if (overrideScriptPath) {
    return { scriptPath: path.resolve(overrideScriptPath), execArgv: [] };
  }

  const execDir = path.dirname(resolveRealExecPath());
  if (isRunningAsSea()) {
    const seaSibling = path.join(execDir, "cpu_worker.cjs");
    if (fs.existsSync(seaSibling)) {
      return { scriptPath: seaSibling, execArgv: [] };
    }
    const distRoot = findUpDir(path.join("dist", "sea", "cpu_worker.cjs"));
    if (distRoot) {
      return { scriptPath: path.join(distRoot, "dist", "sea", "cpu_worker.cjs"), execArgv: [] };
    }
    return { scriptPath: seaSibling, execArgv: [] };
  }

  const moduleDir = resolveModuleDir();
  if (moduleDir !== null) {
    const compiledSibling = path.join(moduleDir, "cpu_worker.js");
    if (fs.existsSync(compiledSibling)) {
      return { scriptPath: compiledSibling, execArgv: [] };
    }
    const cjsSibling = path.join(moduleDir, "cpu_worker.cjs");
    if (fs.existsSync(cjsSibling)) {
      return { scriptPath: cjsSibling, execArgv: [] };
    }
    return { scriptPath: compiledSibling, execArgv: [] };
  }

  const fallbackSea = path.join(execDir, "cpu_worker.cjs");
  return { scriptPath: fallbackSea, execArgv: [] };
}

interface QueuedTask {
  readonly req: WorkerTaskRequest;
  readonly resolvePing?: ((res: WorkerPingResult) => void) | undefined;
  readonly resolveCraft?: ((res: WorkerCraftResult) => void) | undefined;
  readonly resolveRelic?: ((res: WorkerRelicResult) => void) | undefined;
  readonly reject: (err: Error) => void;
}

interface WorkerSlot {
  readonly worker: Worker;
  busy: boolean;
  activeTask: QueuedTask | null;
}

export interface CpuWorkerPoolOptions {
  readonly workerScriptPath?: string | undefined;
}

export class CpuWorkerPool {
  readonly size: number;
  private readonly initData: WorkerInitData;
  private readonly workerScriptPath: string | undefined;
  private readonly slots: WorkerSlot[] = [];
  private readonly idleSlots: WorkerSlot[] = [];
  private readonly queue: QueuedTask[] = [];
  private nextId = 1;
  private closed = false;
  loadedCases: string[] = [];
  loadedRelics = 0;

  constructor(size: number, initData: WorkerInitData = {}, options: CpuWorkerPoolOptions = {}) {
    this.size = Math.max(1, size);
    this.initData = initData;
    this.workerScriptPath = options.workerScriptPath;
  }

  async init(): Promise<void> {
    if (this.slots.length > 0) {
      return;
    }
    const spec = resolveCpuWorkerSpec(this.workerScriptPath);
    const readyPromises: Array<Promise<void>> = [];

    for (let i = 0; i < this.size; i += 1) {
      const worker = new Worker(spec.scriptPath, {
        workerData: this.initData,
        execArgv: [...spec.execArgv],
      });
      const slot: WorkerSlot = {
        worker,
        busy: true,
        activeTask: null,
      };
      this.slots.push(slot);

      const readyP = new Promise<void>((resolve, reject) => {
        let settled = false;
        const onMessage = (raw: unknown): void => {
          const parsed = WorkerOutMsgSchema.safeParse(raw);
          if (!parsed.success) {
            const err = new AppError(
              "POE2-WORKER-ERROR",
              "DaemonError",
              `Invalid worker_threads message: ${parsed.error.issues.map((iss) => iss.message).join("; ")}`,
              { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
            );
            if (!settled) {
              settled = true;
              reject(err);
            } else if (slot.activeTask !== null) {
              const t = slot.activeTask;
              slot.activeTask = null;
              slot.busy = false;
              t.reject(err);
              this.releaseSlot(slot);
            }
            return;
          }

          const msg = parsed.data;
          if (msg.type === "ready") {
            this.loadedCases = msg.loadedCases;
            this.loadedRelics = msg.loadedRelics;
            if (!settled) {
              settled = true;
              slot.busy = false;
              this.releaseSlot(slot);
              resolve();
            }
            return;
          }

          const task = slot.activeTask;
          slot.activeTask = null;
          slot.busy = false;
          if (task !== null) {
            if (!msg.ok) {
              const code =
                msg.code === "POE2-NOT-IMPLEMENTED" ? "POE2-NOT-IMPLEMENTED" : "POE2-WORKER-ERROR";
              const category = code === "POE2-NOT-IMPLEMENTED" ? "NotImplemented" : "InvalidArgs";
              task.reject(
                new AppError(code, category, msg.error, { exitCode: EXIT_CODES.INVALID_ARGS }),
              );
            } else if (msg.op === "ping" && task.resolvePing !== undefined) {
              task.resolvePing(msg.result);
            } else if (msg.op === "craft_mdp" && task.resolveCraft !== undefined) {
              task.resolveCraft(msg.result);
            } else if (msg.op === "relic_2d" && task.resolveRelic !== undefined) {
              task.resolveRelic(msg.result);
            } else {
              task.reject(
                new AppError("POE2-WORKER-ERROR", "DaemonError", "Worker response op mismatch", {
                  exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
                }),
              );
            }
          }
          this.releaseSlot(slot);
        };

        const onError = (err: Error): void => {
          if (!settled) {
            settled = true;
            reject(err);
          } else if (slot.activeTask !== null) {
            const task = slot.activeTask;
            slot.activeTask = null;
            slot.busy = false;
            task.reject(err);
          }
        };

        const onExit = (code: number): void => {
          if (!settled) {
            settled = true;
            reject(new Error(`CPU worker exited before ready (code=${code})`));
          } else if (slot.activeTask !== null) {
            const task = slot.activeTask;
            slot.activeTask = null;
            slot.busy = false;
            task.reject(new Error(`CPU worker exited while busy (code=${code})`));
          }
        };

        worker.on("message", onMessage);
        worker.on("error", onError);
        worker.on("exit", onExit);
      });

      readyPromises.push(readyP);
    }

    await Promise.all(readyPromises);
  }

  private releaseSlot(slot: WorkerSlot): void {
    if (this.closed) {
      return;
    }
    const nextTask = this.queue.shift();
    if (nextTask !== undefined) {
      slot.busy = true;
      slot.activeTask = nextTask;
      slot.worker.postMessage(nextTask.req);
      return;
    }
    this.idleSlots.push(slot);
  }

  private enqueue(task: QueuedTask): void {
    if (this.closed) {
      task.reject(
        new AppError("POE2-WORKER-ERROR", "DaemonError", "CPU worker pool is closed", {
          exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
        }),
      );
      return;
    }
    const slot = this.idleSlots.pop();
    if (slot !== undefined) {
      slot.busy = true;
      slot.activeTask = task;
      slot.worker.postMessage(task.req);
      return;
    }
    this.queue.push(task);
  }

  ping(payload: string): Promise<WorkerPingResult> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<WorkerPingResult>((resolve, reject) => {
      this.enqueue({
        req: { id, op: "ping", payload },
        resolvePing: resolve,
        reject,
      });
    });
  }

  runCraft(caseId: string): Promise<WorkerCraftResult> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<WorkerCraftResult>((resolve, reject) => {
      this.enqueue({
        req: { id, op: "craft_mdp", caseId },
        resolveCraft: resolve,
        reject,
      });
    });
  }

  runRelic(): Promise<WorkerRelicResult> {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<WorkerRelicResult>((resolve, reject) => {
      this.enqueue({
        req: { id, op: "relic_2d" },
        resolveRelic: resolve,
        reject,
      });
    });
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    while (this.queue.length > 0) {
      const t = this.queue.shift();
      t?.reject(new Error("CPU worker pool shut down"));
    }
    const terms: Array<Promise<number>> = [];
    for (const slot of this.slots) {
      terms.push(slot.worker.terminate());
    }
    this.slots.length = 0;
    this.idleSlots.length = 0;
    await Promise.allSettled(terms);
  }
}
