// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, GAME_ID, POB2_ENV_KEYS } from "@pob4agents/core";
import { clearGameDataStoreCache } from "@pob4agents/importers";
import { type BridgePool, normalizeSlotName, validateRpcMethod } from "@pob4agents/lua-bridge";
import { checkAndApplyUpdates, getActiveLang, setActiveLang } from "@pob4agents/updater";
import type { DaemonRpcHost } from "./types.js";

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

// Methods that create or replace a build, or only read the engine, so they
// need no loaded build in the slot first.
const BRIDGE_RPC_SLOT_EXEMPT_METHODS: ReadonlySet<string> = new Set([
  "version",
  "import_code",
  "load_xml",
  "new_build",
  "set_locale",
  "set_translate",
]);

/**
 * Run `fn` with every slot's engine stopped and its lock held, so nothing
 * spawns an engine on half-swapped files. Each engine restarts on its next
 * call and re-imports its last build.
 */
async function withEnginesStopped<T>(pool: BridgePool, fn: () => Promise<T>): Promise<T> {
  const releases: Array<() => void> = [];
  try {
    for (const slot of pool.listSlots()) {
      releases.push(await pool.getSlotMutex(slot).acquire());
      await pool.getSlot(slot).close();
    }
    return await fn();
  } finally {
    for (const release of releases.reverse()) {
      release();
    }
  }
}

async function handleUpdate(
  host: DaemonRpcHost,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const checkOnly = readOptionalBoolean(params, "check_only") ?? false;
  const run = () =>
    checkAndApplyUpdates({
      engineDir: host.engineDir,
      runtimeDir: host.runtimeDir,
      offline: readOptionalBoolean(params, "offline") ?? host.offline,
      checkOnly,
      force: readOptionalBoolean(params, "force") ?? false,
      proxy: readOptionalString(params, "proxy"),
      mirror: readOptionalString(params, "mirror"),
      source: readOptionalString(params, "source"),
      env: host.getEnv(),
      platform: host.getPlatform(),
    });
  const pool = host.getBridgePool();
  if (checkOnly) {
    return { ...(await run()), ok: true, game: GAME_ID };
  }
  const snap = pool === null ? await run() : await withEnginesStopped(pool, run);
  // Parsed engine data (gems, skills, quest rewards) may have changed on disk.
  clearGameDataStoreCache();
  return { ...snap, ok: true, game: GAME_ID };
}

async function handleLang(
  host: DaemonRpcHost,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const env = host.getEnv();
  const rawLang = readOptionalString(params, "lang");
  if (rawLang === undefined || rawLang.trim().length === 0) {
    const active = getActiveLang(host.runtimeDir, env);
    return { ok: true, game: GAME_ID, lang: active.lang, source: active.source };
  }
  const saved = setActiveLang(rawLang, host.runtimeDir, env);
  const slotsUpdated: Record<string, unknown> = {};
  const pool = host.getBridgePool();
  if (pool !== null) {
    for (const slot of pool.listSlots()) {
      slotsUpdated[slot] = await pool.runOnSlot(slot, (c) => c.setLocale(saved.lang));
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

/** One raw bridge method on a slot's engine (the `bridge_rpc` action). */
export async function handleBridgeRpc(
  host: DaemonRpcHost,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const target = normalizeSlotName(
    readOptionalString(params, "target") ?? host.getEnv()[POB2_ENV_KEYS.SLOT],
  );
  const method = readOptionalString(params, "method");
  if (method === undefined || method.trim().length === 0) {
    throw new AppError("POE2-INVALID-ARGS", "InvalidArgs", "bridge_rpc requires 'method'.", {
      exitCode: EXIT_CODES.INVALID_ARGS,
    });
  }
  validateRpcMethod(method);
  const exempt = BRIDGE_RPC_SLOT_EXEMPT_METHODS.has(method);
  if (!exempt) {
    host.requireLoadedSlot(target);
  }
  const pool = host.getBridgePool();
  if (pool === null) {
    throw new AppError(
      "POE2-ENGINE-NOT-FOUND",
      "EngineUnavailable",
      `No valid PoB2 LuaJIT engine found at '${host.engineDir}'. Run 'pob2 bootstrap' first.`,
      { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
    );
  }
  const rpcParams = isRecord(params.params) ? params.params : {};
  const result = await pool.runOnSlot(target, async (client) => {
    if (!exempt) {
      await host.ensureSlotRehydrated(target, client);
    }
    return client.call(method, rpcParams);
  });
  return { ok: true, game: GAME_ID, target, method, result };
}

/** Engine lifecycle, language, raw bridge calls and CPU-pool probes. */
export function registerEngineRpcHandlers(host: DaemonRpcHost): void {
  host.registerRpcHandler("update", (params) => handleUpdate(host, params));
  host.registerRpcHandler("lang", (params) => handleLang(host, params));
  host.registerRpcHandler("bridge_rpc", (params) => handleBridgeRpc(host, params));
  host.registerRpcHandler("cpu_ping", async (params) => {
    const pool = await host.getCpuPool();
    const res = await pool.ping(readOptionalString(params, "payload") ?? "ping");
    return { ok: true, game: GAME_ID, ...res };
  });
  host.registerRpcHandler("craft_mdp", async (params) => {
    const pool = await host.getCpuPool();
    const res = await pool.runCraft(readOptionalString(params, "caseId") ?? "wand_3t");
    return { ok: true, game: GAME_ID, ...res };
  });
  host.registerRpcHandler("relic_2d", async () => {
    const pool = await host.getCpuPool();
    const res = await pool.runRelic();
    return { ok: true, game: GAME_ID, ...res };
  });
}
