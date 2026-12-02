// SPDX-License-Identifier: GPL-3.0-only
import path from "node:path";
import { AppError, CrossGameError, EXIT_CODES, GAME_ID, POB2_ENV_KEYS } from "@pob4agents/core";
import {
  type BridgeClient,
  BridgePool,
  isValidEngineDir,
  MAX_UNDO_STEPS,
  normalizeSlotName,
  validateRpcMethod,
} from "@pob4agents/lua-bridge";
import {
  checkAndApplyUpdates,
  getActiveLang,
  resolveEngineRoot,
  setActiveLang,
} from "@pob4agents/updater";
import { resolveEffectiveAssetsDir, resolveSchemaErrorCode } from "../cli/ssot_assets.js";
import { CpuWorkerPool } from "../workers/cpu_pool.js";
import { registerAnalysisRpcHandlers } from "./handlers_analysis.js";
import { registerRebalanceRuneRpcHandlers } from "./handlers_rebalance_rune.js";
import {
  augmentPostLoadFixups,
  buildLoadFixupExtras,
  mergeUniqueWarnings,
  runBridgeLoadWithFixups,
} from "./load_fixups.js";
import {
  removeDaemonStateIfOwned,
  resolveDaemonIdleSec,
  resolveDaemonStatePath,
} from "./runtime.js";
import {
  buildSlotStatusSnapshot,
  persistSlotsToRecoveryFile,
  rehydrateSlotClientIfNeeded,
  removeSlotRecoveryFile,
  restoreSlotsFromRecoveryFile,
} from "./slot_recovery.js";
import type {
  DaemonManagerOptions,
  DaemonRpcHandler,
  DaemonRpcHost,
  DaemonSlotRecord,
} from "./types.js";
import {
  ensureCodeAndXml,
  extractNotesFromXmlFallback,
  parseBuildInfoFromXml,
  resolveFullPoe2BuildSource,
} from "./worker_bridge.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const val = obj[key];
  return typeof val === "string" ? val : undefined;
}

function readOptionalBoolean(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): boolean | undefined {
  const val = obj[key];
  return typeof val === "boolean" ? val : undefined;
}

const BRIDGE_RPC_SLOT_EXEMPT_METHODS: ReadonlySet<string> = new Set([
  "version",
  "import_code",
  "load_xml",
  "new_build",
  "set_locale",
  "set_translate",
]);

export class DaemonManager implements DaemonRpcHost {
  readonly runtimeDir: string;
  readonly engineDir: string;
  readonly assetsDir: string | undefined;
  readonly luaDir: string | undefined;
  readonly dataDir: string | undefined;
  readonly token: string;
  readonly startedAt: string;
  readonly startedMs: number;
  readonly idleTimeoutSec: number;
  readonly disableGlobalIdle: boolean;
  readonly offline: boolean;
  private readonly env: Readonly<NodeJS.ProcessEnv>;
  private readonly platform: NodeJS.Platform;
  private readonly slots = new Map<string, DaemonSlotRecord>();
  private readonly customHandlers = new Map<string, DaemonRpcHandler>();
  private readonly bridgePool: BridgePool | null;
  private readonly cpuPool: CpuWorkerPool;
  private readonly warmMainWorker: boolean;
  private cpuPoolReady = false;
  private lastActiveMs: number;
  private stopping = false;
  private onShutdownCallback: (() => Promise<void> | void) | null = null;

  constructor(options: DaemonManagerOptions) {
    this.runtimeDir = path.resolve(options.runtimeDir);
    this.env = options.env ?? process.env;
    this.platform = options.platform ?? process.platform;
    this.engineDir = path.resolve(
      options.engineDir ??
        resolveEngineRoot(this.runtimeDir, { env: this.env, platform: this.platform }),
    );
    this.assetsDir = resolveEffectiveAssetsDir({ assetsDir: options.assetsDir, env: this.env });
    this.luaDir = options.luaDir !== undefined ? path.resolve(options.luaDir) : undefined;
    this.dataDir = options.dataDir !== undefined ? path.resolve(options.dataDir) : undefined;
    this.token = options.token;
    this.startedMs = Date.now();
    this.startedAt = new Date(this.startedMs).toISOString();
    this.lastActiveMs = this.startedMs;
    this.idleTimeoutSec = resolveDaemonIdleSec(options.idleTimeoutSec, this.env);
    this.disableGlobalIdle = options.disableGlobalIdle === true;
    this.offline = options.offline === true;
    this.warmMainWorker = options.warmMainWorker === true;

    this.ensureSlotRecord("main");
    this.ensureSlotRecord("compare");
    restoreSlotsFromRecoveryFile(this.runtimeDir, this.slots);

    const engineReady =
      options.bridgeClientFactory !== undefined ||
      isValidEngineDir(this.engineDir, { env: this.env, platform: this.platform });

    if (options.bridgeClientFactory !== undefined) {
      this.bridgePool = new BridgePool({
        clientFactory: options.bridgeClientFactory,
        initialSlots: ["main"],
      });
    } else if (engineReady) {
      this.bridgePool = new BridgePool({
        clientOptions: {
          engineDir: this.engineDir,
          runtimeDir: this.runtimeDir,
          assetsDir: this.assetsDir,
          luaDir: this.luaDir,
          dataDir: this.dataDir,
          env: this.env,
          platform: this.platform,
          lang: getActiveLang(this.runtimeDir, this.env).lang,
        },
        initialSlots: ["main"],
      });
    } else {
      this.bridgePool = null;
    }

    this.cpuPool = new CpuWorkerPool(
      options.cpuWorkerCount ?? 1,
      options.cpuWorkerInit ?? {},
      options.cpuPoolOptions ?? {},
    );

    registerAnalysisRpcHandlers(this);
    registerRebalanceRuneRpcHandlers(this);
  }

  setShutdownHook(hook: () => Promise<void> | void): void {
    this.onShutdownCallback = hook;
  }

  /**
   * Extensibility hook for Stage 2B (`importers` / `analyzer` RPC handlers).
   */
  registerRpcHandler(action: string, handler: DaemonRpcHandler): void {
    this.customHandlers.set(action, handler);
  }

  getEnv(): Readonly<NodeJS.ProcessEnv> {
    return this.env;
  }

  getPlatform(): NodeJS.Platform {
    return this.platform;
  }

  getBridgePool(): BridgePool | null {
    return this.bridgePool;
  }

  getSlotRecord(rawSlot?: string | null): DaemonSlotRecord {
    return this.ensureSlotRecord(rawSlot);
  }
  async ensureSlotRehydrated(rawSlot: string, client: BridgeClient): Promise<void> {
    await rehydrateSlotClientIfNeeded(this.slots.get(normalizeSlotName(rawSlot)), client);
  }
  persistSlotsRecovery(): void {
    persistSlotsToRecoveryFile(this.runtimeDir, this.slots);
  }

  hasLoadedSlot(rawSlot?: string | null): boolean {
    const slotName = normalizeSlotName(rawSlot);
    const rec = this.slots.get(slotName);
    if (rec !== undefined && rec.committedCode !== null) {
      return true;
    }
    return (
      this.bridgePool?.hasSlot(slotName) === true &&
      this.bridgePool.getSlot(slotName).hasLoadedBuild
    );
  }

  requireLoadedSlot(rawSlot?: string | null): DaemonSlotRecord {
    const slotName = normalizeSlotName(rawSlot);
    const rec = this.slots.get(slotName);
    const clientLoaded =
      this.bridgePool?.hasSlot(slotName) === true &&
      this.bridgePool.getSlot(slotName).hasLoadedBuild;
    if (!clientLoaded && (rec === undefined || rec.committedCode === null)) {
      throw new AppError(
        resolveSchemaErrorCode("POE2-NO-BUILD", "POE2-INVALID-ARGS"),
        "InvalidArgs",
        `Build slot '${slotName}' has no build loaded. Run 'pob2 load <source> --target ${slotName}' first.`,
        {
          exitCode: EXIT_CODES.INVALID_ARGS,
          hint: `Load a PoE2 build into slot '${slotName}' first: pob2 load <source> --target ${slotName}`,
          details: { slot: slotName, hasLoadedBuild: false },
        },
      );
    }
    return rec ?? this.ensureSlotRecord(slotName);
  }

  loadIntoSlot(params: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>> {
    return this.handleLoad(params);
  }

  runBridgeRpc(params: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>> {
    return this.handleBridgeRpc(params);
  }

  async start(): Promise<void> {
    if (this.warmMainWorker && this.bridgePool !== null) {
      const mainClient = this.bridgePool.getSlot("main");
      const res = await mainClient.start();
      if (!res.ok) {
        throw res.error;
      }
    }
  }

  private ensureSlotRecord(rawSlot?: string | null): DaemonSlotRecord {
    const slotName = normalizeSlotName(rawSlot);
    let rec = this.slots.get(slotName);
    if (rec === undefined) {
      rec = {
        slotName,
        committedCode: null,
        sourceLabel: null,
        buildInfo: null,
        rev: 0,
        undoStack: [],
        redoStack: [],
      };
      this.slots.set(slotName, rec);
    }
    return rec;
  }

  private async ensureCpuPool(): Promise<CpuWorkerPool> {
    if (!this.cpuPoolReady) {
      await this.cpuPool.init();
      this.cpuPoolReady = true;
    }
    return this.cpuPool;
  }

  isIdle(nowMs = Date.now()): boolean {
    if (this.disableGlobalIdle || this.stopping) {
      return false;
    }
    return (nowMs - this.lastActiveMs) / 1000 >= this.idleTimeoutSec;
  }

  isStopping(): boolean {
    return this.stopping;
  }

  touch(): void {
    this.lastActiveMs = Date.now();
  }

  private buildSlotStatus(slotName: string): Record<string, unknown> {
    const rec = this.ensureSlotRecord(slotName);
    const client = this.bridgePool?.hasSlot(slotName)
      ? this.bridgePool.getSlot(slotName)
      : undefined;
    return buildSlotStatusSnapshot(rec, client);
  }

  buildStatusPayload(): Record<string, unknown> {
    const langInfo = getActiveLang(this.runtimeDir, this.env);
    const slotsStatus: Record<string, unknown> = {};
    for (const name of [...this.slots.keys()].sort()) {
      slotsStatus[name] = this.buildSlotStatus(name);
    }
    const nowMs = Date.now();
    return {
      ok: true,
      game: GAME_ID,
      pid: process.pid,
      alive: !this.stopping,
      winLuaHost: this.platform === "win32",
      stateFile: resolveDaemonStatePath(this.runtimeDir),
      engineDir: this.engineDir,
      runtimeDir: this.runtimeDir,
      lang: langInfo.lang,
      langSource: langInfo.source,
      uptimeSec: Number(((nowMs - this.startedMs) / 1000).toFixed(1)),
      idleSec: Number(((nowMs - this.lastActiveMs) / 1000).toFixed(1)),
      engineAvailable: this.bridgePool !== null,
      main: slotsStatus.main ?? this.buildSlotStatus("main"),
      compare: slotsStatus.compare ?? this.buildSlotStatus("compare"),
      slots: slotsStatus,
    };
  }

  private pushUndoSnapshot(rec: DaemonSlotRecord): void {
    if (rec.committedCode === null) {
      return;
    }
    rec.undoStack.push({
      code: rec.committedCode,
      sourceLabel: rec.sourceLabel,
      buildInfo: rec.buildInfo ? { ...rec.buildInfo } : null,
    });
    while (rec.undoStack.length > MAX_UNDO_STEPS) {
      rec.undoStack.shift();
    }
    rec.redoStack.length = 0;
  }

  private async handleLoad(
    params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    const target = normalizeSlotName(
      readOptionalString(params, "target") ?? this.env[POB2_ENV_KEYS.SLOT],
    );
    const rawInput =
      readOptionalString(params, "code") ??
      readOptionalString(params, "xml") ??
      readOptionalString(params, "xml_code") ??
      readOptionalString(params, "source");
    if (rawInput === undefined || rawInput.trim().length === 0) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "RPC 'load' requires a non-empty 'code', 'xml', or 'source' payload.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }

    const buildsDir = readOptionalString(params, "builds_dir");
    const proxy = readOptionalString(params, "proxy");
    const resolved = await resolveFullPoe2BuildSource(rawInput, {
      engineDir: this.engineDir,
      buildsDirs: buildsDir !== undefined ? [buildsDir] : undefined,
      env: this.env,
      proxy,
      platform: this.platform,
    });
    const sourceLabel = readOptionalString(params, "sourceLabel") ?? resolved.sourceLabel;
    const rec = this.ensureSlotRecord(target);

    let buildInfo: Record<string, unknown> = isRecord(params.buildInfo)
      ? { ...params.buildInfo }
      : { ...parseBuildInfoFromXml(resolved.xml) };
    let notes = extractNotesFromXmlFallback(resolved.xml);
    let fixupWarnings: readonly string[] = [];
    let loadExtras: Record<string, unknown> = {};
    let effectiveCode = resolved.code;
    // Commit under the slot lock so concurrent loads never split record and engine.
    const commitRecord = (): void => {
      this.pushUndoSnapshot(rec);
      rec.committedCode = effectiveCode;
      rec.sourceLabel = sourceLabel;
      rec.buildInfo = buildInfo;
      rec.pendingRehydrate = false;
      rec.rev += 1;
      this.persistSlotsRecovery();
    };

    if (this.bridgePool !== null) {
      await this.bridgePool.runOnSlot(target, async (client) => {
        const res = await runBridgeLoadWithFixups(client, resolved.code, resolved.xml);
        effectiveCode = res.effectiveCode;
        buildInfo = res.buildInfo;
        notes = res.notes;
        fixupWarnings = res.fixupWarnings;
        loadExtras = res.loadExtras;
        commitRecord();
      });
    } else {
      const aug = await augmentPostLoadFixups({
        resolvedXml: resolved.xml,
        ascendClassName: readOptionalString(buildInfo, "ascendClassName") ?? "",
        existingWarnings: [],
        existingFixups: [],
      });
      fixupWarnings = aug.fixupWarnings;
      loadExtras = buildLoadFixupExtras(aug, null);
      commitRecord();
    }

    const allWarnings = mergeUniqueWarnings(resolved.warnings, fixupWarnings);
    return {
      ok: true,
      game: GAME_ID,
      loaded: true,
      target,
      sourceKind: resolved.sourceKind,
      sourceLabel,
      rev: rec.rev,
      undoDepth: rec.undoStack.length,
      redoDepth: rec.redoStack.length,
      buildInfo,
      notes,
      importWarnings: resolved.warnings,
      fixupWarnings,
      ...loadExtras,
      ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
    };
  }

  private async handleUndoOrRedo(
    direction: "undo" | "redo",
    params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    const target = normalizeSlotName(
      readOptionalString(params, "target") ?? this.env[POB2_ENV_KEYS.SLOT],
    );
    // Runs under the slot lock, and the stacks move only after the engine has
    // accepted the restored build, so a failed import leaves history intact.
    const apply = async (client: BridgeClient | null): Promise<Record<string, unknown>> => {
      const rec = this.requireLoadedSlot(target);
      const fromStack = direction === "undo" ? rec.undoStack : rec.redoStack;
      const toStack = direction === "undo" ? rec.redoStack : rec.undoStack;
      const nextEntry = fromStack.at(-1);
      if (nextEntry === undefined) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Build slot '${target}' ${direction} stack is empty.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }

      // call() respawns a dead engine, so the engine confirms every restore.
      if (client !== null) {
        const restoredCode = ensureCodeAndXml(nextEntry.code).code;
        await client.call("import_code", { code: restoredCode, mode: "replace" });
        const info = await client.call("get_build_info", {}).catch(() => nextEntry.buildInfo);
        client.recordLoadedBuild(restoredCode, info ?? undefined);
      }

      fromStack.pop();
      if (rec.committedCode !== null) {
        toStack.push({
          code: rec.committedCode,
          sourceLabel: rec.sourceLabel,
          buildInfo: rec.buildInfo ? { ...rec.buildInfo } : null,
        });
      }
      rec.committedCode = nextEntry.code;
      rec.sourceLabel = nextEntry.sourceLabel;
      rec.buildInfo = nextEntry.buildInfo;
      rec.pendingRehydrate = false;
      rec.rev += 1;
      this.persistSlotsRecovery();

      return {
        ok: true,
        game: GAME_ID,
        action: direction,
        target,
        rev: rec.rev,
        undoDepth: rec.undoStack.length,
        redoDepth: rec.redoStack.length,
        sourceLabel: rec.sourceLabel,
      };
    };

    return this.bridgePool !== null ? this.bridgePool.runOnSlot(target, apply) : apply(null);
  }

  private async handleLang(
    params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    const rawLang = readOptionalString(params, "lang");
    if (rawLang === undefined || rawLang.trim().length === 0) {
      const active = getActiveLang(this.runtimeDir, this.env);
      return { ok: true, game: GAME_ID, lang: active.lang, source: active.source };
    }
    const saved = setActiveLang(rawLang, this.runtimeDir, this.env);
    const slotsUpdated: Record<string, unknown> = {};
    if (this.bridgePool !== null) {
      for (const slot of this.bridgePool.listSlots()) {
        slotsUpdated[slot] = await this.bridgePool.runOnSlot(slot, (c) => c.setLocale(saved.lang));
      }
    }
    return {
      ok: true,
      game: GAME_ID,
      lang: saved.lang,
      source: "config",
      configPath: saved.configPath,
      slotsUpdated,
    };
  }

  private async handleBridgeRpc(
    params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    const target = normalizeSlotName(
      readOptionalString(params, "target") ?? this.env[POB2_ENV_KEYS.SLOT],
    );
    const method = readOptionalString(params, "method");
    if (method === undefined || method.trim().length === 0) {
      throw new AppError("POE2-INVALID-ARGS", "InvalidArgs", "bridge_rpc requires 'method'.", {
        exitCode: EXIT_CODES.INVALID_ARGS,
      });
    }
    validateRpcMethod(method);
    if (!BRIDGE_RPC_SLOT_EXEMPT_METHODS.has(method)) {
      this.requireLoadedSlot(target);
    }
    if (this.bridgePool === null) {
      throw new AppError(
        "POE2-ENGINE-NOT-FOUND",
        "EngineUnavailable",
        `No valid PoB2 LuaJIT engine found at '${this.engineDir}'. Run 'pob2 bootstrap' first.`,
        { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
      );
    }
    const rpcParams = isRecord(params.params) ? params.params : {};
    const result = await this.bridgePool.runOnSlot(target, async (client) => {
      if (!BRIDGE_RPC_SLOT_EXEMPT_METHODS.has(method)) {
        await this.ensureSlotRehydrated(target, client);
      }
      return client.call(method, rpcParams);
    });
    return { ok: true, game: GAME_ID, target, method, result };
  }

  async dispatch(
    action: string,
    params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    this.touch();
    const custom = this.customHandlers.get(action);
    if (custom !== undefined) {
      return custom(params);
    }

    switch (action) {
      case "ping":
        return { ok: true, game: GAME_ID, pong: true, pid: process.pid };
      case "status":
        return this.buildStatusPayload();
      case "stop": {
        const pid = process.pid;
        setImmediate(() => {
          void this.shutdownAll();
        });
        return { ok: true, game: GAME_ID, stopped: true, pid };
      }
      case "lang":
        return this.handleLang(params);
      case "load":
      case "slot_load":
        return this.handleLoad(params);
      case "undo":
      case "slot_undo":
        return this.handleUndoOrRedo("undo", params);
      case "redo":
      case "slot_redo":
        return this.handleUndoOrRedo("redo", params);
      case "bridge_rpc":
        return this.handleBridgeRpc(params);
      case "update": {
        const snap = await checkAndApplyUpdates({
          engineDir: this.engineDir,
          runtimeDir: this.runtimeDir,
          offline: readOptionalBoolean(params, "offline") ?? this.offline,
          checkOnly: readOptionalBoolean(params, "check_only") ?? false,
          force: readOptionalBoolean(params, "force") ?? false,
          proxy: readOptionalString(params, "proxy"),
          mirror: readOptionalString(params, "mirror"),
          env: this.env,
          platform: this.platform,
        });
        return { ...snap, ok: true, game: GAME_ID };
      }
      case "cpu_ping": {
        const pool = await this.ensureCpuPool();
        const payload = readOptionalString(params, "payload") ?? "ping";
        const res = await pool.ping(payload);
        return { ok: true, game: GAME_ID, ...res };
      }
      case "craft_mdp": {
        const pool = await this.ensureCpuPool();
        const caseId = readOptionalString(params, "caseId") ?? "wand_3t";
        const res = await pool.runCraft(caseId);
        return { ok: true, game: GAME_ID, ...res };
      }
      case "relic_2d": {
        const pool = await this.ensureCpuPool();
        const res = await pool.runRelic();
        return { ok: true, game: GAME_ID, ...res };
      }
      default:
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Unknown daemon RPC action: '${action}'.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
    }
  }

  async shutdownAll(): Promise<void> {
    if (this.stopping) {
      return;
    }
    this.stopping = true;
    removeSlotRecoveryFile(this.runtimeDir);
    removeDaemonStateIfOwned(this.runtimeDir, process.pid);
    if (this.bridgePool !== null) {
      await this.bridgePool.closeAll();
    }
    if (this.cpuPoolReady) {
      await this.cpuPool.close();
      this.cpuPoolReady = false;
    }
    if (this.onShutdownCallback !== null) {
      await this.onShutdownCallback();
    }
  }
}

export { CrossGameError };
