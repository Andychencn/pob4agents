// SPDX-License-Identifier: GPL-3.0-only
import {
  type AnalyzerWorker,
  ablateItemAffixes,
  buildSummary,
  compareBuilds,
  diagnoseBuild,
  diffBuilds,
  discoverRuntimeTreeTopology,
  extractBuildNotes,
  inspectAllocatedTree,
  inspectBuildConfig,
  inspectEquippedItems,
  inspectSkillGroups,
  JEWEL_RADIUS_SIZES,
  rankUniquesForBuild,
  runDeepAudit,
  runWhatIf,
  runWhatIfVariants,
  SPECIAL_JEWEL_FAMILIES,
  type SpecialJewelFamily,
  scanSpecialJewelRadar,
} from "@pob4agents/analyzer";
import { AppError, EXIT_CODES, GAME_ID } from "@pob4agents/core";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import {
  buildTreeGraph,
  type PassiveNodeKind,
  planWeaponSetAllocation,
  pruneNodes,
  rankWheels,
  scoreStatLinesOffline,
  steinerShortestPath,
  type TreeNode,
  type WeaponSetCandidateNode,
} from "@pob4agents/solvers";
import { loadRuneInstillCatalog } from "../cli/data_loader.js";
import type { DaemonRpcHost } from "./types.js";
import {
  createDaemonBuildSourceResolver,
  ensureCodeAndXml,
  extractNotesFromXmlFallback,
  wrapBridgeClientAsAnalyzerWorker,
} from "./worker_bridge.js";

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

function readNumList(obj: Readonly<Record<string, unknown>>, key: string): number[] {
  const raw = obj[key];
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: number[] = [];
  for (const item of raw) {
    if (typeof item === "number" && Number.isFinite(item)) {
      out.push(Math.trunc(item));
    }
  }
  return out;
}

function readRecordList(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): Record<string, unknown>[] {
  const raw = obj[key];
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Record<string, unknown>[] = [];
  for (const item of raw) {
    if (isRecord(item)) {
      out.push(item);
    }
  }
  return out;
}

function requireEngineAvailable(
  host: DaemonRpcHost,
): NonNullable<ReturnType<DaemonRpcHost["getBridgePool"]>> {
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

async function runAnalyzerOnSlot<T extends object>(
  host: DaemonRpcHost,
  rawTarget: string | undefined,
  fn: (worker: AnalyzerWorker) => Promise<T>,
): Promise<Record<string, unknown>> {
  const target = normalizeSlotName(rawTarget);
  const rec = host.requireLoadedSlot(target);
  const pool = requireEngineAvailable(host);
  return pool.runOnSlot(target, async (client) => {
    await host.ensureSlotRehydrated(target, client);
    const worker = wrapBridgeClientAsAnalyzerWorker(client, rec, host.engineDir, () =>
      host.persistSlotsRecovery(),
    );
    const result = await fn(worker);
    return Object.fromEntries(Object.entries(result));
  });
}

function parseJewelFamilies(raw: unknown): readonly SpecialJewelFamily[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const allowed = new Set<string>(SPECIAL_JEWEL_FAMILIES);
  const out: SpecialJewelFamily[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      continue;
    }
    const low = item.trim().toLowerCase();
    const hit = SPECIAL_JEWEL_FAMILIES.find((f) => f.toLowerCase() === low);
    if (hit !== undefined && allowed.has(hit)) {
      out.push(hit);
    }
  }
  return out.length > 0 ? out : undefined;
}

function parseRadiusTier(raw: string | undefined): keyof typeof JEWEL_RADIUS_SIZES | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const low = raw.trim().toLowerCase();
  if (low in JEWEL_RADIUS_SIZES) {
    return low;
  }
  return undefined;
}

function toPassiveKind(node: {
  readonly isClassStart: boolean;
  readonly isAscendancy: boolean;
  readonly isJewelSocket: boolean;
  readonly isKeystone: boolean;
  readonly isNotable: boolean;
}): PassiveNodeKind {
  if (node.isClassStart) return "start";
  if (node.isJewelSocket) return "jewel";
  if (node.isKeystone) return "keystone";
  if (node.isNotable) return "notable";
  if (node.isAscendancy) return "ascendancy";
  return "small";
}

async function handleTreeOptimizeRpc(
  host: DaemonRpcHost,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const mode = readStr(params, "mode") ?? "rank-wheels";
  const target = readStr(params, "target");
  const metric = readStr(params, "metric") ?? "CombinedDPS";
  const limit = readNum(params, "limit") ?? 20;

  return runAnalyzerOnSlot(host, target, async (worker) => {
    const treeState = await inspectAllocatedTree(worker);
    const info = await worker.call("get_build_info", {}).catch(() => ({}));
    const charLevel = Math.max(1, Math.min(100, readNum(info, "level") ?? 90));
    const topology = await discoverRuntimeTreeTopology(worker, {
      engineDir: host.engineDir,
      treeVersion: treeState.versionStamp.treeVersion,
    });

    let goldPrices: readonly number[] = [];
    try {
      const cat = loadRuneInstillCatalog({
        assetsDir: host.assetsDir,
        env: host.getEnv(),
      });
      goldPrices = cat.goldRespecPrices;
    } catch {
      goldPrices = [];
    }

    const graphNodes: TreeNode[] = [];
    for (const tn of topology.nodes.values()) {
      graphNodes.push({
        id: tn.nodeId,
        name: tn.name,
        kind: toPassiveKind(tn),
        isAscendancy: tn.isAscendancy,
        isClassStart: tn.isClassStart,
        isAscendancyStart: false,
        isJewelSocket: tn.isJewelSocket,
        groupId: Math.floor(tn.nodeId / 100),
        stats: tn.stats,
        neighbors: tn.neighbors,
      });
    }
    const graph = buildTreeGraph(graphNodes, goldPrices);
    const allocatedIds = treeState.allocatedNodes;

    const metricMap = new Map<number, number>();
    for (const nd of graphNodes) {
      metricMap.set(nd.id, scoreStatLinesOffline(nd.stats, metric));
    }
    try {
      const npRes = await worker.call("node_power", { maxDepth: 4 }, 30_000);
      for (const row of readRecordList(npRes, "report")) {
        const nid = readNum(row, "id") ?? readNum(row, "nodeId");
        const val = readNum(row, "dpsPct") ?? readNum(row, "power") ?? readNum(row, "deltaDps");
        if (nid !== undefined && val !== undefined) {
          metricMap.set(Math.trunc(nid), val);
        }
      }
    } catch {
      // Offline stat heuristic fallback already populated.
    }

    if (mode === "rank-wheels") {
      const wheels = rankWheels({
        graph,
        allocatedIds,
        metricName: metric,
        nodeMetricGain: metricMap,
        maxPointsNeeded: readNum(params, "maxPoints") ?? 12,
        limit,
      });
      return {
        ok: true,
        game: GAME_ID,
        mode,
        topologySource: topology.source,
        metric,
        allocatedCount: allocatedIds.length,
        wheels,
      };
    }

    if (mode === "prune") {
      const protectedIds = new Set(readNumList(params, "protectedNodeIds"));
      const candidates = pruneNodes({
        graph,
        allocatedIds,
        characterLevel: charLevel,
        metricName: metric,
        nodeMetricLoss: metricMap,
        protectedNodeIds: protectedIds,
        maxClusterSize: readNum(params, "maxClusterSize") ?? 6,
        limit,
      });
      return {
        ok: true,
        game: GAME_ID,
        mode,
        topologySource: topology.source,
        characterLevel: charLevel,
        metric,
        candidates,
      };
    }

    if (mode === "steiner") {
      const targetNodeIds = readNumList(params, "targetNodeIds");
      if (targetNodeIds.length === 0) {
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          "tree steiner requires non-empty --targets <id1,id2,...>.",
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
      const steiner = steinerShortestPath(graph, allocatedIds, targetNodeIds);
      return {
        ...steiner,
        game: GAME_ID,
        mode,
        topologySource: topology.source,
      };
    }

    if (mode === "weapon-set") {
      const maxPts = readNum(params, "maxWeaponSetPoints") ?? 24;
      const allocSet = new Set(allocatedIds);
      const candidates: WeaponSetCandidateNode[] = [];
      for (const nd of graphNodes) {
        if (allocSet.has(nd.id) || nd.kind !== "notable" || nd.isAscendancy) {
          continue;
        }
        const gain = metricMap.get(nd.id) ?? 0;
        if (gain > 0) {
          candidates.push({
            nodeId: nd.id,
            preferredSet: candidates.length % 2 === 0 ? 1 : 2,
            metricGain: gain,
            metricName: metric,
          });
        }
      }
      const plan = planWeaponSetAllocation({
        graph,
        sharedNodeIds: allocatedIds,
        candidates: candidates.slice(0, 40),
        characterLevel: charLevel,
        maxWeaponSetPoints: maxPts,
      });
      return {
        ...plan,
        game: GAME_ID,
        mode,
        topologySource: topology.source,
      };
    }

    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Unsupported tree_optimize mode '${mode}'.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  });
}

async function handleExportRpc(
  host: DaemonRpcHost,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const target = normalizeSlotName(readStr(params, "target"));
  const includeXml =
    readBool(params, "include_xml") === true || readStr(params, "format") === "xml";
  const rec = host.requireLoadedSlot(target);
  const pool = host.getBridgePool();

  let code = "";
  let xml = "";
  if (pool?.hasSlot(target)) {
    await pool.runOnSlot(target, async (client) => {
      await host.ensureSlotRehydrated(target, client);
      if (client.hasLoadedBuild) {
        const codeRes = await client.call("export_code", {}).catch(() => ({}));
        code = readStr(codeRes, "code") ?? "";
        if (includeXml) {
          const xmlRes = await client.call("save_xml", {}).catch(() => ({}));
          xml = readStr(xmlRes, "xml") ?? "";
        }
      }
    });
  }

  if (code.length === 0 && xml.length === 0) {
    if (rec.committedCode === null) {
      host.requireLoadedSlot(target);
    }
    const pair = ensureCodeAndXml(rec.committedCode ?? "");
    code = pair.code;
    xml = pair.xml;
  } else if (includeXml && xml.length === 0 && code.length > 0) {
    xml = ensureCodeAndXml(code).xml;
  } else if (code.length === 0 && xml.length > 0) {
    code = ensureCodeAndXml(xml).code;
  }

  return {
    ok: true,
    game: GAME_ID,
    target,
    format: includeXml ? "xml" : "code",
    code,
    ...(includeXml ? { xml } : {}),
  };
}

async function handleCompareRpc(
  host: DaemonRpcHost,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const target = normalizeSlotName(readStr(params, "target"));
  const refSource = readStr(params, "ref_source");
  const refXml = readStr(params, "ref_xml");
  const refTarget = readStr(params, "ref_target");
  host.requireLoadedSlot(target);
  const sourceResolver = createDaemonBuildSourceResolver({
    engineDir: host.engineDir,
    env: host.getEnv(),
    platform: host.getPlatform(),
  });
  requireEngineAvailable(host);

  if (refSource === undefined && refXml === undefined && refTarget !== undefined) {
    const normRef = normalizeSlotName(refTarget);
    if (normRef === target) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Cannot compare build slot '${target}' against itself.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const refRec = host.requireLoadedSlot(normRef);
    const refCode = refRec.committedCode ?? "";
    const resolvedRefXml = ensureCodeAndXml(refCode).xml;
    return runAnalyzerOnSlot(host, target, (worker) =>
      compareBuilds(worker, {
        refXml: resolvedRefXml,
        sourceResolver,
        engineDir: host.engineDir,
      }),
    );
  }

  return runAnalyzerOnSlot(host, target, (worker) =>
    compareBuilds(worker, {
      refSource,
      refXml,
      sourceResolver,
      engineDir: host.engineDir,
    }),
  );
}

function registerMutationAndItemRpcHandlers(host: DaemonRpcHost): void {
  host.registerRpcHandler("what_if", async (params) => {
    const target = normalizeSlotName(readStr(params, "target"));
    const apply = readBool(params, "apply") === true;
    const rec = host.requireLoadedSlot(target);
    const revBefore = rec.rev;
    const rawVariants = params.variants;
    if (Array.isArray(rawVariants)) {
      const variants = rawVariants.filter((item): item is Record<string, unknown> =>
        isRecord(item),
      );
      try {
        const out = await runAnalyzerOnSlot(host, target, (worker) =>
          runWhatIfVariants(worker, variants, { target }),
        );
        return { ...out, rev: revBefore };
      } finally {
        rec.rev = revBefore;
      }
    }
    const { target: _ignoredTarget, apply: _ignoredApply, ...spec } = params;
    try {
      const out = await runAnalyzerOnSlot(host, target, (worker) =>
        runWhatIf(worker, spec, { apply, target }),
      );
      if (!apply) {
        rec.rev = revBefore;
      }
      return { ...out, rev: rec.rev };
    } finally {
      if (!apply) {
        rec.rev = revBefore;
      }
    }
  });

  host.registerRpcHandler("item_ablate", async (params) => {
    const slot = readStr(params, "slot");
    if (slot === undefined) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "item_ablate requires a non-empty 'slot' parameter.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    return runAnalyzerOnSlot(host, readStr(params, "target"), (worker) =>
      ablateItemAffixes(worker, {
        slot,
        rawItemText: readStr(params, "raw_item_text"),
        includeImplicits: readBool(params, "include_implicits"),
      }),
    );
  });

  const uniquesHandler = async (
    params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> => {
    const slot = readStr(params, "slot");
    if (slot === undefined) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "uniques / item_db requires a non-empty 'slot' parameter.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    return runAnalyzerOnSlot(host, readStr(params, "target"), (worker) =>
      rankUniquesForBuild(worker, {
        slot,
        stat: readStr(params, "stat"),
        top: readNum(params, "top"),
        evalSanctified: readBool(params, "eval_sanctified"),
        maxScan: readNum(params, "max_scan"),
      }),
    );
  };
  host.registerRpcHandler("uniques", uniquesHandler);
  host.registerRpcHandler("item_db", uniquesHandler);
}

export function registerAnalysisRpcHandlers(host: DaemonRpcHost): void {
  const buildResolver = () =>
    createDaemonBuildSourceResolver({
      engineDir: host.engineDir,
      env: host.getEnv(),
      platform: host.getPlatform(),
    });

  host.registerRpcHandler("export", (params) => handleExportRpc(host, params));

  host.registerRpcHandler("notes", async (params) => {
    const target = normalizeSlotName(readStr(params, "target"));
    const rec = host.requireLoadedSlot(target);
    const pool = host.getBridgePool();
    if (pool !== null) {
      return runAnalyzerOnSlot(host, target, (worker) => extractBuildNotes(worker));
    }
    const { xml } = ensureCodeAndXml(rec.committedCode ?? "");
    return { ok: true, game: GAME_ID, ...extractNotesFromXmlFallback(xml) };
  });

  host.registerRpcHandler("summary", async (params) => {
    const target = normalizeSlotName(readStr(params, "target"));
    const rec = host.requireLoadedSlot(target);
    const res = await runAnalyzerOnSlot(host, target, (worker) => buildSummary(worker));
    return { ...res, rev: rec.rev };
  });

  host.registerRpcHandler("audit", async (params) =>
    runAnalyzerOnSlot(host, readStr(params, "target"), (worker) =>
      runDeepAudit(worker, {
        overcapTarget: readNum(params, "overcap"),
        chaosFloor: readNum(params, "chaos_floor"),
        engineDir: host.engineDir,
      }),
    ),
  );

  host.registerRpcHandler("diagnose", async (params) => {
    const target = normalizeSlotName(readStr(params, "target"));
    const source = readStr(params, "source") ?? readStr(params, "xml") ?? readStr(params, "code");
    if (source !== undefined) {
      await host.loadIntoSlot({ target, source, sourceLabel: readStr(params, "sourceLabel") });
    }
    return runAnalyzerOnSlot(host, target, (worker) =>
      diagnoseBuild(worker, {
        overcapTarget: readNum(params, "overcap"),
        chaosFloor: readNum(params, "chaos_floor"),
        includeNodePower: readBool(params, "node_power"),
        engineDir: host.engineDir,
      }),
    );
  });

  host.registerRpcHandler("compare", (params) => handleCompareRpc(host, params));

  host.registerRpcHandler("diff", async (params) =>
    runAnalyzerOnSlot(host, readStr(params, "target"), (worker) =>
      diffBuilds(worker, {
        source: readStr(params, "source"),
        xml: readStr(params, "xml"),
        sourceResolver: buildResolver(),
        engineDir: host.engineDir,
      }),
    ),
  );

  host.registerRpcHandler("items", async (params) =>
    runAnalyzerOnSlot(host, readStr(params, "target"), (worker) =>
      inspectEquippedItems(worker, {
        slot: readStr(params, "slot"),
        includeRaw: readBool(params, "include_raw"),
      }),
    ),
  );

  host.registerRpcHandler("skills", async (params) =>
    runAnalyzerOnSlot(host, readStr(params, "target"), (worker) => inspectSkillGroups(worker)),
  );

  const configHandler = async (
    params: Readonly<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> => {
    const target = normalizeSlotName(readStr(params, "target"));
    const rec = host.requireLoadedSlot(target);
    const res = await runAnalyzerOnSlot(host, target, (worker) => inspectBuildConfig(worker));
    if (isRecord(res.raw) && typeof res.raw.rev === "number") {
      res.raw = { ...res.raw, rev: rec.rev };
    }
    return res;
  };
  host.registerRpcHandler("config", configHandler);
  host.registerRpcHandler("config_list", configHandler);

  host.registerRpcHandler("tree", async (params) =>
    runAnalyzerOnSlot(host, readStr(params, "target"), (worker) => inspectAllocatedTree(worker)),
  );

  host.registerRpcHandler("tree_jewel_radar", async (params) =>
    runAnalyzerOnSlot(host, readStr(params, "target"), (worker) =>
      scanSpecialJewelRadar(worker, {
        families: parseJewelFamilies(params.families),
        radiusTier: parseRadiusTier(readStr(params, "radiusTier")),
        topStage2: readNum(params, "topStage2"),
        includeTimelessQuery: readBool(params, "includeTimelessQuery"),
        mainSkillName: readStr(params, "mainSkillName"),
        engineDir: host.engineDir,
      }),
    ),
  );

  host.registerRpcHandler("tree_optimize", async (params) => handleTreeOptimizeRpc(host, params));
  registerMutationAndItemRpcHandlers(host);
}
