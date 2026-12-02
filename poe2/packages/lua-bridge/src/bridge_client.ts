// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import {
  AppError,
  type BridgeHealth,
  type BridgeRequest,
  type BridgeResponse,
  type BridgeTransport,
  EXIT_CODES,
  err,
  isRecord,
  ok,
  type Result,
  readOptionalBoolean,
  readOptionalNumber,
  readOptionalString,
} from "@pob4agents/core";
import {
  type BatchCallItem,
  type BridgeChildProcess,
  type BridgeChildSpawner,
  type BridgeClientOptions,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_STARTUP_TIMEOUT_MS,
  defaultSpawnChild,
  formatRpcErrorMessage,
  LONG_RPC_METHODS,
  LONG_RPC_TIMEOUT_MS,
  makePipeBridgeError,
  type PendingRpc,
  toBridgeAppError,
  validateBatchCalls,
  wireChildStreamDecoders,
} from "./bridge_protocol.js";
import { buildEngineLaunchSpec, type EngineLaunchSpec } from "./engine_command.js";
import { sanitizeBridgeError } from "./guards.js";

export type {
  BatchCallItem,
  BridgeChildProcess,
  BridgeChildSpawner,
  BridgeClientOptions,
} from "./bridge_protocol.js";

export class BridgeClient implements BridgeTransport {
  readonly slotName: string;
  private readonly options: BridgeClientOptions;
  private readonly startupTimeoutMs: number;
  private readonly defaultTimeoutMs: number;
  private readonly maxRecoveryTries: number;
  private readonly spawner: BridgeChildSpawner;

  private proc: BridgeChildProcess | null = null;
  private closing = false;
  private stdoutBuf = "";
  private stderrTail: string[] = [];
  private nextId = 1;
  private reqCount = 0;
  private generation = 0;
  private pending = new Map<number, PendingRpc>();

  private gateSeen = false;
  private helloSeen = false;
  private startupResolve: (() => void) | null = null;
  private startupReject: ((error: AppError) => void) | null = null;

  private backendLabel = "unknown";
  private helloInfo: Record<string, unknown> = {};
  private caps: Record<string, unknown> = {};
  private pobVersion: string | undefined;
  private bridgeVersion: string | undefined;
  private locale: string | undefined;
  private translateEnabled: boolean | undefined;

  lastGoodCode: string | null = null;
  hasLoadedBuild = false;
  buildInfo: Record<string, unknown> | null = null;
  private dirtyBuildState = false;

  constructor(options: BridgeClientOptions) {
    this.slotName = (options.slotName ?? "main").trim() || "main";
    this.options = options;
    this.startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxRecoveryTries = options.maxRecoveryTries ?? 2;
    this.spawner = options.spawnChild ?? defaultSpawnChild;
    this.locale = options.lang;
  }

  isAlive(): boolean {
    return this.proc !== null && this.proc.exitCode === null && !this.proc.killed;
  }

  getGeneration(): number {
    return this.generation;
  }

  getRequestCount(): number {
    return this.reqCount;
  }

  getCaps(): Readonly<Record<string, unknown>> {
    return this.caps;
  }

  getHelloInfo(): Readonly<Record<string, unknown>> {
    return this.helloInfo;
  }

  getPobVersion(): string | undefined {
    return this.pobVersion;
  }

  getBridgeVersion(): string | undefined {
    return this.bridgeVersion;
  }

  getTranslateEnabled(): boolean | undefined {
    return this.translateEnabled;
  }

  getStderrTail(): readonly string[] {
    return [...this.stderrTail];
  }

  recordLoadedBuild(shareCode: string, buildInfo?: Readonly<Record<string, unknown>>): void {
    this.lastGoodCode = shareCode;
    this.hasLoadedBuild = true;
    this.dirtyBuildState = true;
    this.buildInfo = buildInfo ? { ...buildInfo } : this.buildInfo;
  }

  async start(): Promise<Result<void>> {
    try {
      await this.ensureStarted();
      return ok(undefined);
    } catch (error) {
      return err(toBridgeAppError(error));
    }
  }

  async request(req: BridgeRequest): Promise<Result<BridgeResponse>> {
    const started = Date.now();
    try {
      const result = await this.call(req.method, req.params ?? {}, req.timeoutMs);
      return ok({ id: req.id, result, durationMs: Math.max(0, Date.now() - started) });
    } catch (error) {
      return err(toBridgeAppError(error));
    }
  }

  async health(): Promise<Result<BridgeHealth>> {
    const ready = this.isAlive();
    const payload: BridgeHealth =
      this.pobVersion !== undefined
        ? { ready, backend: this.backendLabel, engineVersion: this.pobVersion }
        : { ready, backend: this.backendLabel };
    return ok(payload);
  }

  async close(): Promise<void> {
    this.closing = true;
    this.terminateChild(
      new AppError("POE2-BRIDGE-ERROR", "BridgeError", "PoB2 bridge closed.", {
        exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
      }),
    );
  }

  abort(): void {
    this.closing = true;
    this.terminateChild(
      new AppError("POE2-BRIDGE-ERROR", "BridgeError", "PoB2 bridge aborted.", {
        exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
      }),
    );
  }

  private resolveLaunchSpec(): EngineLaunchSpec {
    if (this.options.launchSpecOverride !== undefined) {
      return this.options.launchSpecOverride;
    }
    return buildEngineLaunchSpec({
      engineDir: this.options.engineDir,
      dataDir: this.options.dataDir,
      runtimeDir: this.options.runtimeDir,
      luaDir: this.options.luaDir,
      assetsDir: this.options.assetsDir,
      slotName: this.slotName,
      lang: this.locale,
      platform: this.options.platform,
      env: this.options.env,
      execPath: this.options.execPath,
      cliEntryArgs: this.options.cliEntryArgs,
    });
  }

  private async ensureStarted(): Promise<void> {
    if (this.isAlive()) {
      return;
    }
    this.closing = false;
    const spec = this.resolveLaunchSpec();
    this.backendLabel = spec.backend;
    if (spec.env.POB2_USER_PATH && this.options.launchSpecOverride === undefined) {
      fs.mkdirSync(spec.env.POB2_USER_PATH, { recursive: true });
    }

    this.stdoutBuf = "";
    this.stderrTail = [];
    this.gateSeen = false;
    this.helloSeen = false;
    this.caps = {};
    this.helloInfo = {};
    this.hasLoadedBuild = false;
    this.dirtyBuildState = false;

    const child = this.spawner(spec);
    this.proc = child;
    this.generation += 1;
    const startupPromise = this.createStartupPromise(child);
    this.attachChildListeners(child);
    await startupPromise;
    await this.probeVersionAndLocale();
  }

  private createStartupPromise(child: BridgeChildProcess): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.proc !== child) {
          return;
        }
        const tail = this.stderrTail.slice(-6).join(" | ");
        const timeoutErr = new AppError(
          "POE2-BRIDGE-ERROR",
          "BridgeError",
          `Timed out after ${this.startupTimeoutMs}ms waiting for PoB2 Lua handshake${tail ? ` (stderr: ${tail})` : ""}`,
          {
            exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
            details: { timeoutMs: this.startupTimeoutMs },
          },
        );
        this.terminateChild(timeoutErr);
        reject(timeoutErr);
      }, this.startupTimeoutMs);

      this.startupResolve = () => {
        clearTimeout(timer);
        this.startupResolve = null;
        this.startupReject = null;
        resolve();
      };
      this.startupReject = (error: AppError) => {
        clearTimeout(timer);
        this.startupResolve = null;
        this.startupReject = null;
        reject(error);
      };
    });
  }

  private async probeVersionAndLocale(): Promise<void> {
    if (!this.options.skipVersionProbe) {
      try {
        const verRes = await this.sendBatchDirect([{ method: "version", params: {} }], 10_000);
        const ver = verRes[0];
        if (ver !== undefined) {
          if (isRecord(ver.caps)) {
            this.caps = { ...ver.caps };
          }
          const pobVer = readOptionalString(ver, "pobVersion");
          if (pobVer) {
            this.pobVersion = pobVer;
          }
          const trans = readOptionalBoolean(ver, "translate");
          if (trans !== undefined) {
            this.translateEnabled = trans;
          }
        }
      } catch {
        // Minimal/mock hosts may omit the version RPC.
      }
    }
    if (this.locale && this.caps.localeSwitch === true) {
      try {
        await this.sendBatchDirect(
          [{ method: "set_locale", params: { lang: this.locale } }],
          5_000,
        );
      } catch {
        // Non-fatal locale sync.
      }
    }
  }

  private attachChildListeners(child: BridgeChildProcess): void {
    child.stdin.on("error", (errObj: Error) => {
      this.handleTransportCrash(
        child,
        makePipeBridgeError(`PoB2 Lua stdin pipe error: ${errObj.message}`, errObj),
      );
    });
    const { flushStderr } = wireChildStreamDecoders(child, {
      isCurrent: () => this.proc === child,
      getStdoutBuf: () => this.stdoutBuf,
      setStdoutBuf: (next) => {
        this.stdoutBuf = next;
      },
      onStdoutLine: (line) => this.handleStdoutLine(line),
      stderrTail: this.stderrTail,
    });
    child.on("error", (errObj: Error) => {
      this.handleTransportCrash(child, toBridgeAppError(errObj));
    });
    child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      flushStderr();
      const tail = this.stderrTail.slice(-6).join(" | ");
      this.handleTransportCrash(
        child,
        new AppError(
          "POE2-BRIDGE-ERROR",
          "BridgeError",
          `PoB2 Lua worker exited unexpectedly (code=${String(code)}, signal=${String(signal)})${tail ? ` (stderr: ${tail})` : ""}`,
          { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE, details: { exitCode: code, signal } },
        ),
      );
    });
  }

  private handleStdoutLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (!isRecord(parsed)) {
      return;
    }
    const eventName = readOptionalString(parsed, "event");
    if (eventName !== undefined) {
      this.handleEvent(eventName, isRecord(parsed.data) ? parsed.data : {});
      return;
    }
    const msgId = readOptionalNumber(parsed, "id");
    if (msgId === undefined) {
      return;
    }
    const pending = this.pending.get(msgId);
    if (pending === undefined) {
      return;
    }
    this.pending.delete(msgId);
    clearTimeout(pending.timer);

    if (parsed.ok === false || (parsed.error !== undefined && parsed.error !== null)) {
      const cleanMsg = sanitizeBridgeError(formatRpcErrorMessage(parsed.error), {
        env: this.options.env,
      });
      pending.reject(
        new AppError(
          "POE2-LUA-RUNTIME-ERROR",
          "LuaError",
          `RPC '${pending.method}' failed: ${cleanMsg}`,
          {
            exitCode: EXIT_CODES.INVALID_ARGS,
            details: { method: pending.method, rawError: parsed.error },
          },
        ),
      );
      return;
    }
    const resObj: Record<string, unknown> = isRecord(parsed.result)
      ? parsed.result
      : { value: parsed.result };
    this.syncStateAfterResult(pending.method, resObj);
    pending.resolve(resObj);
  }

  private handleEvent(eventName: string, data: Record<string, unknown>): void {
    if (eventName === "gate_result") {
      if (data.ok !== true) {
        this.terminateChild(
          new AppError(
            "POE2-LUA-LOAD-ERROR",
            "LuaError",
            `PoB2 bridge gate_result failed: ${JSON.stringify(data.failed ?? "unknown")}`,
            { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE, details: { gate: data } },
          ),
        );
        return;
      }
      this.gateSeen = true;
    } else if (eventName === "hello") {
      this.helloInfo = { ...data };
      const pobVer = readOptionalString(data, "pobVersion");
      if (pobVer) {
        this.pobVersion = pobVer;
      }
      const bridgeVer = readOptionalString(data, "bridge");
      if (bridgeVer) {
        this.bridgeVersion = bridgeVer;
      }
      this.helloSeen = true;
    }
    if (this.gateSeen && this.helloSeen && this.startupResolve !== null) {
      this.startupResolve();
    }
  }

  private syncStateAfterResult(method: string, result: Record<string, unknown>): void {
    if (method === "set_locale") {
      const lang = readOptionalString(result, "lang");
      if (lang) {
        this.locale = lang;
      }
      const tr = readOptionalBoolean(result, "translate");
      if (tr !== undefined) {
        this.translateEnabled = tr;
      }
    } else if (method === "set_translate") {
      const en = readOptionalBoolean(result, "enabled") ?? readOptionalBoolean(result, "translate");
      if (en !== undefined) {
        this.translateEnabled = en;
      }
    } else if (method === "import_code" || method === "load_xml" || method === "new_build") {
      this.hasLoadedBuild = true;
      this.dirtyBuildState = true;
    }
  }

  private handleTransportCrash(child: BridgeChildProcess, error: AppError): void {
    if (this.proc !== child) {
      return;
    }
    this.proc = null;
    this.hasLoadedBuild = false;
    this.dirtyBuildState = false;
    this.failAllPending(error);
  }

  private terminateChild(error: AppError): void {
    const child = this.proc;
    this.proc = null;
    this.hasLoadedBuild = false;
    this.dirtyBuildState = false;
    this.failAllPending(error);
    if (!child) {
      return;
    }
    try {
      child.stdin.end();
    } catch {
      // Ignore broken pipe on shutdown.
    }
    try {
      child.kill();
    } catch {
      // Ignore already exited child.
    }
  }

  private failAllPending(error: AppError): void {
    if (this.startupReject !== null) {
      this.startupReject(error);
    }
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  private async ensureReadyWithAutoRespawn(isReplacingBuild: boolean): Promise<void> {
    let lastError: unknown;
    const attempts = Math.max(1, this.maxRecoveryTries);
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (this.isAlive()) {
        break;
      }
      try {
        await this.ensureStarted();
        break;
      } catch (error) {
        lastError = error;
        if (this.closing || attempt + 1 >= attempts) {
          throw error;
        }
      }
    }
    if (!this.isAlive()) {
      throw toBridgeAppError(lastError ?? new Error("PoB2 Lua worker failed to start."));
    }
    if (!isReplacingBuild && !this.hasLoadedBuild && this.lastGoodCode !== null) {
      await this.restoreLastGoodBuild();
    }
  }

  async restoreLastGoodBuild(timeoutMs = 35_000): Promise<boolean> {
    if (this.hasLoadedBuild && this.isAlive()) {
      return true;
    }
    if (this.lastGoodCode === null) {
      this.hasLoadedBuild = false;
      this.buildInfo = null;
      return false;
    }
    if (!this.isAlive()) {
      await this.ensureStarted();
    }
    await this.sendBatchDirect(
      [{ method: "import_code", params: { code: this.lastGoodCode, mode: "replace" } }],
      timeoutMs,
    );
    this.hasLoadedBuild = true;
    return true;
  }

  async call(
    method: string,
    params: Readonly<Record<string, unknown>> = {},
    timeoutMs?: number | undefined,
  ): Promise<Record<string, unknown>> {
    const effTimeout =
      timeoutMs ?? (LONG_RPC_METHODS.has(method) ? LONG_RPC_TIMEOUT_MS : this.defaultTimeoutMs);
    const results = await this.callBatch([{ method, params }], effTimeout);
    return results[0] ?? {};
  }

  private resetWorkerForCleanReload(): void {
    this.buildInfo = null;
    this.terminateChild(
      new AppError("POE2-BRIDGE-ERROR", "BridgeError", "PoB2 bridge recycled for clean reload.", {
        exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
      }),
    );
  }

  async callBatch(
    calls: readonly BatchCallItem[],
    timeoutMs?: number | undefined,
  ): Promise<Array<Record<string, unknown>>> {
    if (calls.length === 0) {
      return [];
    }
    const isReplacing = validateBatchCalls(calls);
    if (isReplacing && this.isAlive() && (this.hasLoadedBuild || this.dirtyBuildState)) {
      // #34-B7: Recycle the Lua worker before overwriting an already-loaded slot so zero
      // residual Build/config/calcs/passive/item state leaks across builds.
      this.resetWorkerForCleanReload();
    }
    await this.ensureReadyWithAutoRespawn(isReplacing);
    if (isReplacing) {
      this.dirtyBuildState = true;
    }
    return this.sendBatchDirect(calls, timeoutMs ?? this.defaultTimeoutMs);
  }

  private sendBatchDirect(
    calls: readonly BatchCallItem[],
    timeoutMs: number,
  ): Promise<Array<Record<string, unknown>>> {
    const child = this.proc;
    if (!child || !this.isAlive() || child.stdin.destroyed || !child.stdin.writable) {
      const deadErr = makePipeBridgeError(
        "PoB2 Lua worker stdin is closed or process is not running.",
      );
      if (child) {
        this.handleTransportCrash(child, deadErr);
      }
      return Promise.reject(deadErr);
    }

    const lines: string[] = [];
    const promises: Array<Promise<Record<string, unknown>>> = [];
    for (const item of calls) {
      const id = this.nextId;
      this.nextId += 1;
      this.reqCount += 1;
      lines.push(JSON.stringify({ id, method: item.method, params: item.params ?? {} }));
      promises.push(
        new Promise<Record<string, unknown>>((resolve, reject) => {
          const timer = setTimeout(() => {
            this.pending.delete(id);
            const timeoutErr = new AppError(
              "POE2-BRIDGE-ERROR",
              "BridgeError",
              `PoB2 Lua RPC '${item.method}' timed out after ${timeoutMs}ms`,
              {
                exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
                details: { method: item.method, timeoutMs, timedOut: true },
              },
            );
            this.terminateChild(timeoutErr);
            reject(timeoutErr);
          }, timeoutMs);
          this.pending.set(id, { method: item.method, resolve, reject, timer });
        }),
      );
    }

    const payload = `${lines.join("\n")}\n`;
    try {
      child.stdin.write(payload, (writeErr?: Error | null) => {
        if (writeErr) {
          this.handleTransportCrash(
            child,
            makePipeBridgeError(`PoB2 Lua stdin write failed: ${writeErr.message}`, writeErr),
          );
        }
      });
    } catch (writeThrown) {
      const msg = writeThrown instanceof Error ? writeThrown.message : String(writeThrown);
      this.handleTransportCrash(
        child,
        makePipeBridgeError(`PoB2 Lua stdin write threw: ${msg}`, writeThrown),
      );
    }
    return Promise.all(promises);
  }

  async setLocale(lang: string): Promise<Record<string, unknown>> {
    this.locale = lang;
    if (!this.isAlive()) {
      return { ok: true, lang, translate: lang !== "en", started: false };
    }
    return this.call("set_locale", { lang }, 5_000);
  }

  async getEngineDiagnostics(): Promise<Record<string, unknown>> {
    return this.call("get_engine_diagnostics", {});
  }
}
