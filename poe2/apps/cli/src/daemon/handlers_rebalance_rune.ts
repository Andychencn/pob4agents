// SPDX-License-Identifier: GPL-3.0-only
import {
  type AnalyzerWorker,
  type CraftSlotCandidateBundle,
  evaluateInstillsLive,
  evaluateRunesLive,
  inspectSkillGroups,
  optimizeCraftForSlot,
} from "@pob4agents/analyzer";
import { AppError, EXIT_CODES, GAME_ID } from "@pob4agents/core";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import {
  buildOfflineSpiritPackOptions,
  isUnknownArray,
  solveSpiritPlan,
  spiritDeficit,
  statSnapshotFromPobStats,
} from "@pob4agents/solvers";
import { loadCraftEngine, loadRuneInstillCatalog } from "../cli/data_loader.js";
import { runLiveFixGaps } from "./live_rebalance.js";
import type { DaemonRpcHost } from "./types.js";
import { wrapBridgeClientAsAnalyzerWorker } from "./worker_bridge.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !isUnknownArray(value);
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

function parseCandidateBundles(raw: unknown): CraftSlotCandidateBundle[] {
  if (!isUnknownArray(raw)) {
    return [];
  }
  const out: CraftSlotCandidateBundle[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    const baseName = readStr(item, "baseName");
    const rawTargets = isUnknownArray(item.targets)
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
    const rec = host.requireLoadedSlot(target);
    const revBefore = rec.rev;
    const overcapTarget = readNum(params, "overcap") ?? 20;
    const chaosTarget = readNum(params, "chaos_target") ?? 0;
    const apply = readBool(params, "apply") === true;
    const catalog = loadRuneInstillCatalog({ assetsDir: host.assetsDir, env: host.getEnv() });

    try {
      const out = await runOnSlot(host, target, (worker) =>
        runLiveFixGaps(worker, catalog, { overcapTarget, chaosTarget, apply }),
      );
      if (!apply) {
        rec.rev = revBefore;
      }
      return out;
    } finally {
      if (!apply) {
        rec.rev = revBefore;
      }
    }
  });

  host.registerRpcHandler("spirit", async (params) => {
    const target = readStr(params, "target");
    host.requireLoadedSlot(target);
    const metric = readStr(params, "metric") ?? "CombinedDPS";
    const catalog = loadRuneInstillCatalog({ assetsDir: host.assetsDir, env: host.getEnv() });

    return runOnSlot(host, target, async (worker) => {
      const info = await worker.call("get_build_info", {});
      const statsRes = await worker.call("get_stats", {});
      const rawStats = isRecord(statsRes.stats) ? statsRes.stats : {};
      const skills = await inspectSkillGroups(worker).catch(() => null);
      const snap = statSnapshotFromPobStats(rawStats, {
        level: readNum(info, "level") ?? 90,
        ascendancy: readStr(info, "ascendClassName") ?? "",
      });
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
