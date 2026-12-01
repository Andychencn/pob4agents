// SPDX-License-Identifier: GPL-3.0-only
import {
  type AnalyzerWorker,
  buildSummary,
  type CraftSlotCandidateBundle,
  evaluateInstillsLive,
  evaluateRunesLive,
  inspectEquippedItems,
  inspectSkillGroups,
  optimizeCraftForSlot,
} from "@pob4agents/analyzer";
import { AppError, EXIT_CODES, GAME_ID } from "@pob4agents/core";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import {
  buildOfflineSpiritPackOptions,
  type EquippedSlotAudit,
  type RuneInstillCatalog,
  resolveItemAugmentTypes,
  type StatSnapshot,
  solveFixGaps,
  solveSpiritPlan,
  spiritDeficit,
} from "@pob4agents/solvers";
import { loadCraftEngine, loadRuneInstillCatalog } from "../cli/data_loader.js";
import type { DaemonRpcHost } from "./types.js";
import { wrapBridgeClientAsAnalyzerWorker } from "./worker_bridge.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStr(obj: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const val = obj[key];
  return typeof val === "string" && val.trim().length > 0 ? val : undefined;
}

function readNum(obj: Readonly<Record<string, unknown>>, key: string): number | undefined {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function readBool(obj: Readonly<Record<string, unknown>>, key: string): boolean | undefined {
  const val = obj[key];
  return typeof val === "boolean" ? val : undefined;
}

function requirePool(host: DaemonRpcHost): NonNullable<ReturnType<DaemonRpcHost["getBridgePool"]>> {
  const pool = host.getBridgePool();
  if (pool === null) {
    throw new AppError(
      "POE2-ENGINE-NOT-FOUND",
      "EngineUnavailable",
      `No valid PoB2 LuaJIT engine found at '${host.engineDir}'. Run 'pob2 bootstrap' first.`,
      { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
    );
  }
  return pool;
}

async function runOnSlot<T extends object>(
  host: DaemonRpcHost,
  rawTarget: string | undefined,
  fn: (worker: AnalyzerWorker) => Promise<T>,
): Promise<Record<string, unknown>> {
  const target = normalizeSlotName(rawTarget);
  const rec = host.requireLoadedSlot(target);
  const pool = requirePool(host);
  return pool.runOnSlot(target, async (client) => {
    const worker = wrapBridgeClientAsAnalyzerWorker(client, rec, host.engineDir);
    const result = await fn(worker);
    return Object.fromEntries(Object.entries(result));
  });
}

function pickDefNum(
  defence: Readonly<Record<string, number | null>>,
  key: string,
  fallback: number,
): number {
  const val = defence[key];
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function buildStatSnapshotFromLiveSummary(
  summary: Awaited<ReturnType<typeof buildSummary>>,
): StatSnapshot {
  const def = summary.defence;
  const fireRes = pickDefNum(def, "FireResist", 75);
  const coldRes = pickDefNum(def, "ColdResist", 75);
  const lightRes = pickDefNum(def, "LightningResist", 75);
  const fireOver = Math.max(0, pickDefNum(def, "FireOvercap", 0));
  const coldOver = Math.max(0, pickDefNum(def, "ColdOvercap", 0));
  const lightOver = Math.max(0, pickDefNum(def, "LightningOvercap", 0));
  const spiritTotal = pickDefNum(def, "Spirit", summary.spirit);
  const spiritUnreserved = pickDefNum(def, "SpiritUnreserved", spiritTotal);
  const spiritReserved = Math.max(0, spiritTotal - spiritUnreserved);

  return {
    level: summary.build.level,
    ascendancy: summary.build.ascendClassName,
    strVal: pickDefNum(def, "Str", 100),
    reqStr: pickDefNum(def, "ReqStr", 0),
    dexVal: pickDefNum(def, "Dex", 100),
    reqDex: pickDefNum(def, "ReqDex", 0),
    intVal: pickDefNum(def, "Int", 100),
    reqInt: pickDefNum(def, "ReqInt", 0),
    fireTotal: fireRes + fireOver,
    fireMax: pickDefNum(def, "FireResistMax", 75),
    coldTotal: coldRes + coldOver,
    coldMax: pickDefNum(def, "ColdResistMax", 75),
    lightningTotal: lightRes + lightOver,
    lightningMax: pickDefNum(def, "LightningResistMax", 75),
    chaosTotal: pickDefNum(def, "ChaosResist", 0),
    chaosMax: pickDefNum(def, "ChaosResistMax", 75),
    spiritTotal,
    spiritReserved,
    spiritUnreserved,
    combinedDps: summary.primaryDps,
    totalEhp: summary.totalEhp,
    giantsBlood: false,
    ws2ReqStr: 0,
    ws2ReqDex: 0,
    ws2ReqInt: 0,
    ws2StrVal: null,
    ws2DexVal: null,
    ws2IntVal: null,
  };
}

const CATALYST_SLOTS: ReadonlySet<string> = new Set(["amulet", "ring 1", "ring 2"]);
const WEAPON_SLOT_NAMES: ReadonlySet<string> = new Set([
  "weapon 1",
  "weapon 2",
  "weapon 1 swap",
  "weapon 2 swap",
]);

function buildEquippedSlotAudits(
  equipped: Awaited<ReturnType<typeof inspectEquippedItems>>,
  catalog: RuneInstillCatalog,
): EquippedSlotAudit[] {
  const byId = new Map<number, Readonly<Record<string, unknown>>>();
  for (const item of equipped.items) {
    const id = readNum(item, "id");
    if (id !== undefined) {
      byId.set(Math.trunc(id), item);
    }
  }
  const out: EquippedSlotAudit[] = [];
  for (const slot of equipped.slots) {
    const slotName = readStr(slot, "name");
    const selId =
      readNum(slot, "selItemId") ?? readNum(slot, "selectedId") ?? readNum(slot, "itemId") ?? 0;
    if (slotName === undefined || selId <= 0) {
      continue;
    }
    const itemId = Math.trunc(selId);
    const item = byId.get(itemId);
    if (item === undefined) {
      continue;
    }
    const rawText = readStr(item, "raw") ?? "";
    const itemType = readStr(item, "type") ?? "";
    const baseName = readStr(item, "baseName") ?? "";
    const name = readStr(item, "name") ?? baseName;
    const rarity = readStr(item, "rarity") ?? "Rare";
    const parity = resolveItemAugmentTypes({
      itemType,
      rawText,
      baseName,
      socketBoundNames: catalog.socketBoundNames,
    });
    const boundRunes = parity.lockedSocketIndices
      .map((idx) => parity.existingRunes[idx])
      .filter((rn): rn is string => typeof rn === "string" && rn.length > 0);
    const editableSocketCount = parity.isMirrored
      ? 0
      : Math.max(0, parity.runeSocketCount - boundRunes.length);
    const slotLow = slotName.toLowerCase();
    out.push({
      slotName,
      itemId,
      name,
      baseName,
      rarity,
      itemType,
      rawText,
      parity,
      editableSocketCount,
      preservedBoundRunes: boundRunes,
      catalystEligible: CATALYST_SLOTS.has(slotLow) && !parity.isMirrored,
      isWeaponSlot: WEAPON_SLOT_NAMES.has(slotLow),
    });
  }
  return out;
}

function parseCandidateBundles(raw: unknown): CraftSlotCandidateBundle[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: CraftSlotCandidateBundle[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    const baseName = readStr(item, "baseName");
    const rawTargets = Array.isArray(item.targets)
      ? item.targets.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      : [];
    if (baseName === undefined || rawTargets.length === 0) {
      continue;
    }
    out.push({
      label: readStr(item, "label") ?? `${baseName} (${rawTargets.join(", ")})`,
      baseName,
      ilvl: readNum(item, "ilvl") ?? 82,
      targets: rawTargets,
      estimatedDpsGainPct: readNum(item, "estimatedDpsGainPct"),
      estimatedEhpGainPct: readNum(item, "estimatedEhpGainPct"),
    });
  }
  return out;
}

export function registerRebalanceRuneRpcHandlers(host: DaemonRpcHost): void {
  // Alias `rpc` -> `bridge_rpc` for Python-Oracle compatibility (`trade_generate_query`, etc.).
  host.registerRpcHandler("rpc", async (params) => {
    const res = await host.runBridgeRpc(params);
    return isRecord(res.result) ? res.result : res;
  });

  host.registerRpcHandler("rune_rank", async (params) => {
    const target = readStr(params, "target");
    host.requireLoadedSlot(target);
    const catalog = loadRuneInstillCatalog({ assetsDir: host.assetsDir, env: host.getEnv() });
    const report = await runOnSlot(host, target, (worker) =>
      evaluateRunesLive(worker, {
        catalog,
        slot: readStr(params, "slot"),
        itemType: readStr(params, "item_type"),
        baseName: readStr(params, "base_name"),
        charLevel: readNum(params, "level"),
        isShaman: readBool(params, "shaman"),
        metric: readStr(params, "metric") ?? "CombinedDPS",
        maxBudgetEx: readNum(params, "budget"),
        limit: readNum(params, "limit") ?? 12,
        topLiveEval: readNum(params, "top_live_eval") ?? 28,
      }),
    );
    return { ...report, ok: true, game: GAME_ID, patch: catalog.version };
  });

  host.registerRpcHandler("rank_instill", async (params) => {
    const target = readStr(params, "target");
    host.requireLoadedSlot(target);
    const catalog = loadRuneInstillCatalog({ assetsDir: host.assetsDir, env: host.getEnv() });
    const report = await runOnSlot(host, target, (worker) =>
      evaluateInstillsLive(worker, {
        catalog,
        metric: readStr(params, "metric") ?? "CombinedDPS",
        maxBudgetEx: readNum(params, "budget"),
        limit: readNum(params, "limit") ?? 15,
        topLiveEval: readNum(params, "top_live_eval") ?? 20,
      }),
    );
    return { ...report, ok: true, game: GAME_ID, patch: catalog.version };
  });

  host.registerRpcHandler("fix_gaps", async (params) => {
    const target = readStr(params, "target");
    host.requireLoadedSlot(target);
    const overcapTarget = readNum(params, "overcap") ?? 20;
    const chaosTarget = readNum(params, "chaos_target") ?? 0;
    const catalog = loadRuneInstillCatalog({ assetsDir: host.assetsDir, env: host.getEnv() });

    return runOnSlot(host, target, async (worker) => {
      const summary = await buildSummary(worker);
      const equipped = await inspectEquippedItems(worker, { includeRaw: true });
      const snap = buildStatSnapshotFromLiveSummary(summary);
      const slots = buildEquippedSlotAudits(equipped, catalog);
      const report = solveFixGaps({
        current: snap,
        bareNet: snap,
        slots,
        attrNodes: [],
        catalog,
        overcapTarget,
        chaosTarget,
      });
      return {
        ...report,
        ok: true,
        game: GAME_ID,
        evalMode: "live_daemon_slot",
        applied: false,
      };
    });
  });

  host.registerRpcHandler("spirit", async (params) => {
    const target = readStr(params, "target");
    host.requireLoadedSlot(target);
    const metric = readStr(params, "metric") ?? "CombinedDPS";
    const catalog = loadRuneInstillCatalog({ assetsDir: host.assetsDir, env: host.getEnv() });

    return runOnSlot(host, target, async (worker) => {
      const summary = await buildSummary(worker);
      const skills = await inspectSkillGroups(worker).catch(() => null);
      const snap = buildStatSnapshotFromLiveSummary(summary);
      const deficit = spiritDeficit(snap);
      const options = buildOfflineSpiritPackOptions(catalog.spiritSupports, metric);
      const plan = solveSpiritPlan({
        mode: deficit > 0 ? "rescue" : "pack",
        targetSpirit: deficit > 0 ? deficit : Math.max(0, Math.floor(snap.spiritTotal)),
        options,
      });
      return {
        ...plan,
        ok: true,
        game: GAME_ID,
        evalMode: "live_daemon_slot",
        spiritTotal: snap.spiritTotal,
        spiritReserved: snap.spiritReserved,
        spiritUnreserved: snap.spiritUnreserved,
        skillGroupCount: skills?.groups.length ?? 0,
        applied: false,
      };
    });
  });

  host.registerRpcHandler("craft_for_slot", async (params) => {
    const target = readStr(params, "target");
    host.requireLoadedSlot(target);
    const slot = readStr(params, "slot");
    const budgetEx = readNum(params, "budgetEx");
    if (slot === undefined || budgetEx === undefined) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "craft_for_slot requires 'slot' and positive 'budgetEx'.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const candidates = parseCandidateBundles(params.candidates);
    const engine = loadCraftEngine({ assetsDir: host.assetsDir, env: host.getEnv() });
    const rawRealm = readStr(params, "realm");
    const realm = rawRealm === "tw" || rawRealm === "cn" ? rawRealm : "intl";

    return runOnSlot(host, target, (worker) =>
      optimizeCraftForSlot({
        slot,
        budgetEx,
        engine,
        candidates,
        worker,
        realm,
        nSims: readNum(params, "nSims"),
        seed: readNum(params, "seed"),
      }),
    );
  });
}
