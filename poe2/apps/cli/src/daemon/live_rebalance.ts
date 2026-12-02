// SPDX-License-Identifier: GPL-3.0-only
import type { AnalyzerWorker } from "@pob4agents/analyzer";
import { BuildTransaction, captureDigest } from "@pob4agents/lua-bridge";
import {
  type AttributeKey,
  type AttributeNodeInfo,
  type EquippedSlotAudit,
  type FixGapsReport,
  type RuneInstillCatalog,
  resolveItemAugmentTypes,
  type StatSnapshot,
  solveFixGaps,
  statSnapshotFromPobStats,
  stripReplaceableRunesFromItemRaw,
} from "@pob4agents/solvers";

const CHARM_SLOTS: ReadonlySet<string> = new Set(["Charm 1", "Charm 2", "Charm 3"]);
const FLASK_SLOTS: ReadonlySet<string> = new Set(["Flask 1", "Flask 2"]);
const CATALYST_SLOTS: ReadonlySet<string> = new Set([
  "amulet",
  "ring 1",
  "ring 2",
  "ring 3",
  "belt",
]);
const WEAPON_SLOT_NAMES: ReadonlySet<string> = new Set([
  "weapon 1",
  "weapon 2",
  "weapon 1 swap",
  "weapon 2 swap",
]);
const GIANTS_BLOOD_RE = /giant'?s\s+blood/i;
const RADIUS_JEWEL_RE =
  /(?:from nothing|controlled metamorphosis|against the darkness|time-lost|undying hate|heroic tragedy|radius:)/i;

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

function parseOverrideAttr(rawOv: unknown): AttributeKey | null {
  if (typeof rawOv === "number") {
    if (rawOv === 1) return "str";
    if (rawOv === 2) return "dex";
    if (rawOv === 3) return "int";
    return null;
  }
  if (typeof rawOv === "string") {
    const low = rawOv.trim().toLowerCase();
    if (low === "1" || low === "str" || low === "strength") return "str";
    if (low === "2" || low === "dex" || low === "dexterity") return "dex";
    if (low === "3" || low === "int" || low === "intelligence") return "int";
    return null;
  }
  if (isRecord(rawOv)) {
    const name = `${readStr(rawOv, "name") ?? ""} ${readStr(rawOv, "attr") ?? ""}`.toLowerCase();
    if (name.includes("str")) return "str";
    if (name.includes("dex")) return "dex";
    if (name.includes("int")) return "int";
    if ((readNum(rawOv, "grantedStrength") ?? 0) > 0) return "str";
    if ((readNum(rawOv, "grantedDexterity") ?? 0) > 0) return "dex";
    if ((readNum(rawOv, "grantedIntelligence") ?? 0) > 0) return "int";
  }
  return null;
}

async function readWorkerStats(worker: AnalyzerWorker): Promise<Record<string, unknown>> {
  const res = await worker.call("get_stats", {});
  return isRecord(res.stats) ? res.stats : {};
}

interface LiveSlotAuditEntry {
  readonly audit: EquippedSlotAudit;
  readonly strippedRawText: string;
  readonly strippedRunes: readonly string[];
}

function collectAttributeNodes(
  nodesMap: Readonly<Record<string, unknown>>,
  allocatedNodes: readonly unknown[],
  overrides: Readonly<Record<string, unknown>>,
  nodeModes: Readonly<Record<string, unknown>>,
  ws1Set: ReadonlySet<number>,
  ws2Set: ReadonlySet<number>,
  radiusJewelNodes: readonly number[],
): AttributeNodeInfo[] {
  const jewelCoords: Array<readonly [number, number]> = [];
  for (const jnid of radiusJewelNodes) {
    const jnd = nodesMap[String(jnid)];
    if (isRecord(jnd)) {
      const x = readNum(jnd, "x");
      const y = readNum(jnd, "y");
      if (x !== undefined && y !== undefined) {
        jewelCoords.push([x, y]);
      }
    }
  }

  const out: AttributeNodeInfo[] = [];
  for (const rawNid of allocatedNodes) {
    if (typeof rawNid !== "number" || !Number.isFinite(rawNid)) {
      continue;
    }
    const nid = Math.trunc(rawNid);
    const nd = nodesMap[String(nid)];
    if (!isRecord(nd) || nd.attribute !== true) {
      continue;
    }
    const curAttr = parseOverrideAttr(overrides[String(nid)]);
    if (curAttr === null) {
      continue;
    }
    const rawMode = readNum(nodeModes, String(nid));
    const modeNum =
      rawMode !== undefined ? Math.trunc(rawMode) : ws1Set.has(nid) ? 1 : ws2Set.has(nid) ? 2 : 0;
    const allocMode: 0 | 1 | 2 = modeNum === 1 ? 1 : modeNum === 2 ? 2 : 0;

    let inRadiusJewel = false;
    const nx = readNum(nd, "x");
    const ny = readNum(nd, "y");
    if (jewelCoords.length > 0 && nx !== undefined && ny !== undefined) {
      for (const [jx, jy] of jewelCoords) {
        if (Math.hypot(nx - jx, ny - jy) <= 1600.0) {
          inRadiusJewel = true;
          break;
        }
      }
    }
    out.push({ nodeId: nid, currentAttr: curAttr, allocMode, inRadiusJewel });
  }
  return out;
}

export interface RunLiveFixGapsOptions {
  readonly overcapTarget: number;
  readonly chaosTarget: number;
}

export interface LiveFixGapsResult extends FixGapsReport {
  readonly evalMode: "live_cow";
  readonly applied: false;
  readonly cowRollbackVerified: boolean;
}

interface EquippedSlotsAuditResult {
  readonly liveSlots: readonly LiveSlotAuditEntry[];
  readonly radiusJewelNodes: readonly number[];
  readonly hasActiveCharm: boolean;
  readonly hasWs2Equip: boolean;
}

async function auditEquippedSlotsLive(
  worker: AnalyzerWorker,
  listing: Readonly<Record<string, unknown>>,
  catalog: RuneInstillCatalog,
  isShaman: boolean,
): Promise<EquippedSlotsAuditResult> {
  const itemsById = new Map<number, Readonly<Record<string, unknown>>>();
  if (Array.isArray(listing.items)) {
    for (const it of listing.items) {
      if (isRecord(it)) {
        const id = readNum(it, "id");
        if (id !== undefined) {
          itemsById.set(Math.trunc(id), it);
        }
      }
    }
  }

  const radiusJewelNodes: number[] = [];
  const liveSlots: LiveSlotAuditEntry[] = [];
  let hasActiveCharm = false;
  let hasWs2Equip = false;

  const rawSlots = Array.isArray(listing.slots) ? listing.slots : [];
  for (const sl of rawSlots) {
    if (!isRecord(sl)) continue;
    const slotName = readStr(sl, "name");
    const selId =
      readNum(sl, "selItemId") ?? readNum(sl, "selectedId") ?? readNum(sl, "itemId") ?? 0;
    if (slotName === undefined || selId <= 0) continue;
    const itemId = Math.trunc(selId);
    const meta = itemsById.get(itemId);
    if (meta === undefined) continue;

    const rawRes: Record<string, unknown> = await worker
      .call("item_raw", { id: itemId })
      .catch((): Record<string, unknown> => ({}));
    const rawText = readStr(rawRes, "raw") ?? readStr(meta, "raw") ?? "";

    if (CHARM_SLOTS.has(slotName)) {
      if (sl.active === true) hasActiveCharm = true;
      continue;
    }
    if (FLASK_SLOTS.has(slotName)) {
      continue;
    }
    const nodeId = readNum(sl, "nodeId");
    if (nodeId !== undefined && nodeId > 0) {
      if (RADIUS_JEWEL_RE.test(rawText)) {
        radiusJewelNodes.push(Math.trunc(nodeId));
      }
      continue;
    }
    if (slotName === "Weapon 1 Swap" || slotName === "Weapon 2 Swap") {
      hasWs2Equip = true;
    }

    const itemType = readStr(meta, "type") ?? "";
    const baseName = readStr(meta, "baseName") ?? "";
    const name = readStr(meta, "name") ?? baseName;
    const rarity = readStr(meta, "rarity") ?? "RARE";
    const parity = resolveItemAugmentTypes({
      itemType,
      rawText,
      baseName,
      socketBoundNames: catalog.socketBoundNames,
    });
    const stripped = stripReplaceableRunesFromItemRaw(rawText, catalog, {
      itemType,
      baseName,
      isShaman,
    });
    const editableSocketCount = parity.isMirrored
      ? 0
      : Math.max(0, parity.runeSocketCount - stripped.preservedBoundRunes.length);
    const slotLow = slotName.toLowerCase();

    liveSlots.push({
      strippedRawText: stripped.strippedRawText,
      strippedRunes: stripped.strippedRunes,
      audit: {
        slotName,
        itemId,
        name,
        baseName,
        rarity: rarity.toUpperCase(),
        itemType,
        rawText,
        parity,
        editableSocketCount,
        preservedBoundRunes: stripped.preservedBoundRunes,
        catalystEligible:
          CATALYST_SLOTS.has(slotLow) &&
          !parity.isMirrored &&
          !parity.isCorrupted &&
          !parity.isSanctified,
        isWeaponSlot: WEAPON_SLOT_NAMES.has(slotLow),
      },
    });
  }

  return { liveSlots, radiusJewelNodes, hasActiveCharm, hasWs2Equip };
}

async function measureBaselineAndBareNet(
  worker: AnalyzerWorker,
  params: {
    readonly liveSlots: readonly LiveSlotAuditEntry[];
    readonly hasActiveCharm: boolean;
    readonly hasWs2Equip: boolean;
    readonly level: number;
    readonly ascendancy: string;
    readonly giantsBlood: boolean;
  },
): Promise<{
  readonly currentSnap: StatSnapshot;
  readonly bareSnap: StatSnapshot;
  readonly rollbackVerified: boolean;
}> {
  const beforeDigest = await captureDigest(worker);
  const tx = new BuildTransaction(worker, { scope: "ACTIVE_SETS", willCommit: false });
  await tx.begin(beforeDigest);

  let currentSnap: StatSnapshot;
  let bareSnap: StatSnapshot;
  let rollbackVerified = true;
  try {
    if (params.hasActiveCharm) {
      for (const cname of ["Charm 1", "Charm 2", "Charm 3"]) {
        await worker.call("set_slot_active", { slotName: cname, active: false }).catch(() => null);
      }
    }
    const ws1Stats = await readWorkerStats(worker);
    let ws2Stats: Record<string, unknown> | null = null;
    if (params.hasWs2Equip) {
      await worker.call("set_weapon_swap", { on: true });
      ws2Stats = await readWorkerStats(worker);
      await worker.call("set_weapon_swap", { on: false });
    }
    currentSnap = statSnapshotFromPobStats(ws1Stats, {
      level: params.level,
      ascendancy: params.ascendancy,
      giantsBlood: params.giantsBlood,
      ws2Stats,
    });

    let anyStripped = false;
    for (const entry of params.liveSlots) {
      if (entry.strippedRunes.length > 0) {
        await worker.call("add_item", {
          raw: entry.strippedRawText,
          slotName: entry.audit.slotName,
        });
        anyStripped = true;
      }
    }
    if (anyStripped) {
      const bareWs1 = await readWorkerStats(worker);
      let bareWs2: Record<string, unknown> | null = null;
      if (params.hasWs2Equip) {
        await worker.call("set_weapon_swap", { on: true });
        bareWs2 = await readWorkerStats(worker);
        await worker.call("set_weapon_swap", { on: false });
      }
      bareSnap = statSnapshotFromPobStats(bareWs1, {
        level: params.level,
        ascendancy: params.ascendancy,
        giantsBlood: params.giantsBlood,
        ws2Stats: bareWs2,
      });
    } else {
      bareSnap = currentSnap;
    }
  } finally {
    const chk = await tx.rollbackVerified(beforeDigest);
    rollbackVerified = chk.verified;
  }

  return { currentSnap, bareSnap, rollbackVerified };
}

/**
 * Execute genuine Step-0 live net-gap analysis (real `get_stats` Str/Dex/Int/Req/Res/Overcap,
 * Charm exclusion, WS2 requirement audit, replaceable-rune stripping in CoW, and +5 attribute
 * node collection) before running `solveFixGaps`.
 */
export async function runLiveFixGaps(
  worker: AnalyzerWorker,
  catalog: RuneInstillCatalog,
  options: RunLiveFixGapsOptions,
): Promise<LiveFixGapsResult> {
  const warnings: string[] = [];
  const info = await worker.call("get_build_info", {});
  const level = Math.max(1, Math.min(100, Math.trunc(readNum(info, "level") ?? 90)));
  const ascendancy = readStr(info, "ascendClassName") ?? readStr(info, "ascendancyName") ?? "";
  const isShaman = ascendancy.toLowerCase() === "shaman";

  const listing = await worker.call("list_items", {});
  const tstate = await worker.call("get_tree_state", {});
  const tdata = await worker.call("tree_data", {});
  const wsState: Record<string, unknown> = await worker
    .call("get_weapon_set_state", {})
    .catch((): Record<string, unknown> => ({}));
  const nodesMap = isRecord(tdata.nodes) ? tdata.nodes : {};
  const allocatedNodes = Array.isArray(tstate.allocatedNodes) ? tstate.allocatedNodes : [];

  let giantsBlood = false;
  for (const rawNid of allocatedNodes) {
    if (typeof rawNid !== "number") continue;
    const nd = nodesMap[String(Math.trunc(rawNid))];
    if (isRecord(nd) && GIANTS_BLOOD_RE.test(readStr(nd, "name") ?? "")) {
      giantsBlood = true;
    }
  }

  const slotAudit = await auditEquippedSlotsLive(worker, listing, catalog, isShaman);
  if (slotAudit.hasActiveCharm) {
    warnings.push(
      "Hit-triggered Charm(s) deactivated for permanent resistance & overcap calculation.",
    );
  }

  const overrides = isRecord(wsState.hashOverrides)
    ? wsState.hashOverrides
    : isRecord(tstate.overrides)
      ? tstate.overrides
      : {};
  const nodeModes = isRecord(wsState.nodeModes) ? wsState.nodeModes : {};
  const ws1Set = new Set<number>(
    Array.isArray(wsState.weaponSet1Nodes)
      ? wsState.weaponSet1Nodes.filter((n): n is number => typeof n === "number")
      : [],
  );
  const ws2Set = new Set<number>(
    Array.isArray(wsState.weaponSet2Nodes)
      ? wsState.weaponSet2Nodes.filter((n): n is number => typeof n === "number")
      : [],
  );
  const attrNodes = collectAttributeNodes(
    nodesMap,
    allocatedNodes,
    overrides,
    nodeModes,
    ws1Set,
    ws2Set,
    slotAudit.radiusJewelNodes,
  );

  const { currentSnap, bareSnap, rollbackVerified } = await measureBaselineAndBareNet(worker, {
    liveSlots: slotAudit.liveSlots,
    hasActiveCharm: slotAudit.hasActiveCharm,
    hasWs2Equip: slotAudit.hasWs2Equip,
    level,
    ascendancy,
    giantsBlood,
  });

  const report = solveFixGaps({
    current: currentSnap,
    bareNet: bareSnap,
    slots: slotAudit.liveSlots.map((e) => e.audit),
    attrNodes,
    catalog,
    overcapTarget: options.overcapTarget,
    chaosTarget: options.chaosTarget,
  });

  return {
    ...report,
    warnings: [...new Set([...warnings, ...report.warnings])],
    evalMode: "live_cow",
    applied: false,
    cowRollbackVerified: rollbackVerified,
  };
}
