// SPDX-License-Identifier: GPL-3.0-only

import fs from "node:fs";
import { readBooleanOr, readStringOr } from "@pob4agents/core";
import {
  extractLuaTableBody,
  findTreeLua,
  parseJewelSlotsFromLua,
  parseLuaIntTable,
} from "@pob4agents/lua-bridge";
import {
  type AnalyzerWorker,
  readFiniteNumber,
  readInteger,
  readNumberArray,
  readRecordArray,
} from "../worker_adapter.js";

export interface TopologyNode {
  readonly nodeId: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly isJewelSocket: boolean;
  readonly isKeystone: boolean;
  readonly isNotable: boolean;
  readonly isSmall: boolean;
  readonly isClassStart: boolean;
  readonly isAscendancy: boolean;
  readonly hash?: string | undefined;
  readonly stats: readonly string[];
  readonly neighbors: readonly number[];
}

export interface RuntimeTreeTopology {
  readonly source: "bridge_runtime" | "tree_lua" | "injected";
  readonly treeVersion: string;
  readonly nodes: ReadonlyMap<number, TopologyNode>;
  readonly jewelSockets: readonly TopologyNode[];
  readonly keystones: readonly TopologyNode[];
  readonly classStartNodeIds: readonly number[];
}

export const JEWEL_RADIUS_SIZES: Readonly<
  Record<string, { readonly outer: number; readonly inner: number }>
> = {
  small: { outer: 800, inner: 0 },
  medium: { outer: 1200, inner: 0 },
  large: { outer: 1500, inner: 0 },
  very_large: { outer: 1800, inner: 0 },
  massive: { outer: 2200, inner: 0 },
  ring_medium: { outer: 1500, inner: 800 },
  ring_large: { outer: 1800, inner: 1100 },
  ring_massive: { outer: 2200, inner: 1400 },
} as const;

const LUA_ENTRY_RE = /\[\s*(\d+)\s*\]\s*=\s*\{/g;
const NUM_FIELD = (field: string): RegExp =>
  new RegExp(`(?:\\[\\s*"${field}"\\s*\\]|\\b${field}\\b)\\s*=\\s*(-?\\d+(?:\\.\\d+)?)`);
const STR_FIELD = (field: string): RegExp =>
  new RegExp(`(?:\\[\\s*"${field}"\\s*\\]|\\b${field}\\b)\\s*=\\s*"([^"]*)"`);
const BOOL_TRUE = (field: string): RegExp =>
  new RegExp(`(?:\\[\\s*"${field}"\\s*\\]|\\b${field}\\b)\\s*=\\s*true\\b`);

const RE_X = NUM_FIELD("x");
const RE_Y = NUM_FIELD("y");
const RE_GROUP = NUM_FIELD("group");
const RE_ORBIT = NUM_FIELD("orbit");
const RE_ORBIT_INDEX = NUM_FIELD("orbitIndex");
const RE_NAME = STR_FIELD("name");
const RE_ASC_NAME = STR_FIELD("ascendancyName");
const RE_IS_SOCKET = BOOL_TRUE("isJewelSocket");
const RE_IS_KEYSTONE = BOOL_TRUE("isKeystone");
const RE_IS_NOTABLE = BOOL_TRUE("isNotable");
const RE_IS_ASC_START = BOOL_TRUE("isAscendancyStart");
const RE_IS_ONLY_IMAGE = BOOL_TRUE("isOnlyImage");
const RE_CLASS_START = NUM_FIELD("classStartIndex");

function scanIndexedLuaBlocks(
  body: string,
): Array<{ readonly id: number; readonly block: string }> {
  const out: Array<{ readonly id: number; readonly block: string }> = [];
  let pos = 0;
  const len = body.length;

  while (pos < len) {
    LUA_ENTRY_RE.lastIndex = pos;
    const match = LUA_ENTRY_RE.exec(body);
    if (match === null || match[1] === undefined) {
      break;
    }
    const id = Number.parseInt(match[1], 10);
    const braceStart = match.index + match[0].length - 1;
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let endIdx = -1;

    for (let i = braceStart; i < len; i += 1) {
      const ch = body[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx < 0) break;
    out.push({ id, block: body.slice(braceStart + 1, endIdx) });
    pos = endIdx + 1;
  }
  return out;
}

function extractGroupCoords(
  treeLuaText: string,
): Map<number, { readonly x: number; readonly y: number }> {
  const groupsBody = extractLuaTableBody(treeLuaText, "groups", { topLevelReturn: true });
  const coords = new Map<number, { readonly x: number; readonly y: number }>();
  if (groupsBody === null) return coords;
  for (const { id, block } of scanIndexedLuaBlocks(groupsBody)) {
    const xm = RE_X.exec(block);
    const ym = RE_Y.exec(block);
    if (xm?.[1] !== undefined && ym?.[1] !== undefined) {
      coords.set(id, {
        x: Number.parseFloat(xm[1]),
        y: Number.parseFloat(ym[1]),
      });
    }
  }
  return coords;
}

function extractOrbitConstants(treeLuaText: string): {
  readonly radii: ReadonlyMap<number, number>;
  readonly skillsPerOrbit: ReadonlyMap<number, number>;
} {
  const constBody = extractLuaTableBody(treeLuaText, "constants", { topLevelReturn: true });
  if (constBody === null) {
    return { radii: new Map(), skillsPerOrbit: new Map() };
  }
  const radBody = extractLuaTableBody(constBody, "orbitRadii");
  const skillsBody = extractLuaTableBody(constBody, "skillsPerOrbit");
  const radii = new Map<number, number>();
  const skillsPerOrbit = new Map<number, number>();
  if (radBody !== null) {
    for (const [k, v] of parseLuaIntTable(radBody).entries()) {
      radii.set(k - 1, v);
    }
  }
  if (skillsBody !== null) {
    for (const [k, v] of parseLuaIntTable(skillsBody).entries()) {
      skillsPerOrbit.set(k - 1, v);
    }
  }
  return { radii, skillsPerOrbit };
}

// tree.lua stores each edge as `[i]={ id=N, orbit=K }`; only `id` is a node id.
const CONNECTION_ID_RE = /(?:\[\s*"id"\s*\]|\bid\b)\s*=\s*(\d+)/g;

function parseConnectionIds(block: string): number[] {
  const connBody = extractLuaTableBody(block, "connections");
  if (connBody === null) return [];
  const ids = new Set<number>();
  for (const m of connBody.matchAll(CONNECTION_ID_RE)) {
    const n = Number.parseInt(m[1] ?? "", 10);
    if (Number.isFinite(n) && n > 0) ids.add(n);
  }
  return [...ids];
}

/**
 * The node's own fields with every nested table emptied, so a key inside
 * `connections`, `options` or `stats` (such as a connection's `orbit`) never
 * shadows the node's key of the same name.
 */
function topLevelFields(block: string): string {
  let out = "";
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (const ch of block) {
    if (inStr) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') {
      inStr = true;
    } else if (ch === "{") {
      depth += 1;
      if (depth === 1) out += ch;
      continue;
    } else if (ch === "}") {
      depth -= 1;
    }
    if (depth === 0) out += ch;
  }
  return out;
}

/**
 * 100% dynamic runtime parser for `TreeData/<ver>/tree.lua` — ZERO hardcoded socket IDs,
 * coordinates, or socket counts! Survives PoE2 1.0 passive tree expansions cleanly.
 */
export function parseTreeTopologyFromLua(
  treeLuaText: string,
  treeVersion = "runtime",
): RuntimeTreeTopology {
  const nodesBody = extractLuaTableBody(treeLuaText, "nodes", { topLevelReturn: true });
  const jewelSlotIds = new Set<number>(parseJewelSlotsFromLua(treeLuaText).values());
  const groups = extractGroupCoords(treeLuaText);
  const { radii, skillsPerOrbit } = extractOrbitConstants(treeLuaText);

  const nodes = new Map<number, TopologyNode>();
  const rawConnections = new Map<number, readonly number[]>();
  const neighborLists = new Map<number, number[]>();
  const jewelSockets: TopologyNode[] = [];
  const keystones: TopologyNode[] = [];
  const classStartNodeIds: number[] = [];

  if (nodesBody !== null) {
    for (const { id: nodeId, block: fullBlock } of scanIndexedLuaBlocks(nodesBody)) {
      const block = topLevelFields(fullBlock);
      // Mastery art: PoB never links or allocates these.
      if (RE_IS_ONLY_IMAGE.test(block)) continue;
      const name = RE_NAME.exec(block)?.[1]?.trim() ?? "";
      const ascName = RE_ASC_NAME.exec(block)?.[1]?.trim() ?? "";
      const isAscendancy = ascName.length > 0;
      const isJewelSocket =
        !isAscendancy &&
        name.toLowerCase() !== "charm socket" &&
        (RE_IS_SOCKET.test(block) ||
          jewelSlotIds.has(nodeId) ||
          name.toLowerCase() === "jewel socket");
      const isKeystone = RE_IS_KEYSTONE.test(block);
      const isNotable = RE_IS_NOTABLE.test(block);
      const classesStart = extractLuaTableBody(fullBlock, "classesStart");
      const isClassStart =
        (classesStart !== null && classesStart.trim().length > 0) || RE_CLASS_START.test(block);
      const isAscStart = RE_IS_ASC_START.test(block);

      let x = Number.parseFloat(RE_X.exec(block)?.[1] ?? "NaN");
      let y = Number.parseFloat(RE_Y.exec(block)?.[1] ?? "NaN");
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        const gId = Number.parseInt(RE_GROUP.exec(block)?.[1] ?? "-1", 10);
        const grp = groups.get(gId);
        if (grp !== undefined) {
          const orbit = Number.parseInt(RE_ORBIT.exec(block)?.[1] ?? "0", 10);
          const orbitIdx = Number.parseInt(RE_ORBIT_INDEX.exec(block)?.[1] ?? "0", 10);
          const r = radii.get(orbit) ?? 0;
          const cnt = Math.max(1, skillsPerOrbit.get(orbit) ?? 1);
          const angle = (2 * Math.PI * orbitIdx) / cnt;
          x = grp.x + r * Math.sin(angle);
          y = grp.y - r * Math.cos(angle);
        } else {
          x = 0;
          y = 0;
        }
      }

      const neighbors: number[] = [];
      neighborLists.set(nodeId, neighbors);
      rawConnections.set(nodeId, parseConnectionIds(fullBlock));
      const node: TopologyNode = {
        nodeId,
        name,
        x,
        y,
        isJewelSocket,
        isKeystone,
        isNotable,
        isSmall: !isJewelSocket && !isKeystone && !isNotable && !isClassStart && !isAscStart,
        isClassStart,
        isAscendancy,
        stats: [],
        neighbors,
      };
      nodes.set(nodeId, node);
      if (isJewelSocket) jewelSockets.push(node);
      if (isKeystone) keystones.push(node);
      if (isClassStart) classStartNodeIds.push(nodeId);
    }
  }

  // tree.lua lists most edges on one end only; the solvers expect both. Like
  // PoB's PassiveTree, link only two distinct nodes that both exist.
  for (const [nodeId, raw] of rawConnections) {
    const own = neighborLists.get(nodeId);
    for (const other of raw) {
      const back = neighborLists.get(other);
      if (own === undefined || back === undefined || other === nodeId) continue;
      if (!own.includes(other)) own.push(other);
      if (!back.includes(nodeId)) back.push(nodeId);
    }
  }

  jewelSockets.sort((a, b) => a.nodeId - b.nodeId);
  keystones.sort((a, b) => a.nodeId - b.nodeId);
  classStartNodeIds.sort((a, b) => a - b);

  return {
    source: "tree_lua",
    treeVersion,
    nodes,
    jewelSockets,
    keystones,
    classStartNodeIds,
  };
}

export function loadTreeTopologyFromEngineDir(
  engineDir: string,
  treeVersion?: string,
): RuntimeTreeTopology | null {
  const found = findTreeLua(engineDir, treeVersion);
  if (found === null) return null;
  const text = fs.readFileSync(found.filePath, "utf8");
  return parseTreeTopologyFromLua(text, found.version);
}

export async function discoverRuntimeTreeTopology(
  worker: AnalyzerWorker,
  options: {
    readonly topologyOverride?: RuntimeTreeTopology | undefined;
    readonly engineDir?: string | undefined;
    readonly treeVersion?: string | undefined;
  } = {},
): Promise<RuntimeTreeTopology> {
  if (options.topologyOverride !== undefined) {
    return options.topologyOverride;
  }

  try {
    const res = await worker.call("get_tree_topology", {});
    const rawNodes = readRecordArray(res, "nodes");
    if (rawNodes.length > 0) {
      const nodes = new Map<number, TopologyNode>();
      const jewelSockets: TopologyNode[] = [];
      const keystones: TopologyNode[] = [];
      const classStartNodeIds: number[] = [];
      for (const rn of rawNodes) {
        const nodeId = readInteger(rn, "id", readInteger(rn, "nodeId", 0));
        if (nodeId <= 0) continue;
        const name = readStringOr(rn, "name") || readStringOr(rn, "dn");
        const isAsc = readBooleanOr(rn, "isAscendancy", false);
        const isJewelSocket =
          !isAsc &&
          name.toLowerCase() !== "charm socket" &&
          (readBooleanOr(rn, "isJewelSocket", false) ||
            readStringOr(rn, "type").toLowerCase() === "socket");
        const isKeystone =
          readBooleanOr(rn, "isKeystone", false) ||
          readStringOr(rn, "type").toLowerCase() === "keystone";
        const isNotable =
          readBooleanOr(rn, "isNotable", false) ||
          readStringOr(rn, "type").toLowerCase() === "notable";
        const isClassStart = readBooleanOr(rn, "isClassStart", false);
        const rawStats = Array.isArray(rn.stats)
          ? rn.stats.filter((s): s is string => typeof s === "string")
          : Array.isArray(rn.sd)
            ? rn.sd.filter((s): s is string => typeof s === "string")
            : [];
        const node: TopologyNode = {
          nodeId,
          name,
          x: readFiniteNumber(rn, "x", 0),
          y: readFiniteNumber(rn, "y", 0),
          isJewelSocket,
          isKeystone,
          isNotable,
          isSmall: !isJewelSocket && !isKeystone && !isNotable && !isClassStart,
          isClassStart,
          isAscendancy: isAsc,
          ...(readStringOr(rn, "hash").length > 0 ? { hash: readStringOr(rn, "hash") } : {}),
          stats: rawStats,
          neighbors: readNumberArray(rn, "neighbors").map((n) => Math.trunc(n)),
        };
        nodes.set(nodeId, node);
        if (isJewelSocket) jewelSockets.push(node);
        if (isKeystone) keystones.push(node);
        if (isClassStart) classStartNodeIds.push(nodeId);
      }
      jewelSockets.sort((a, b) => a.nodeId - b.nodeId);
      keystones.sort((a, b) => a.nodeId - b.nodeId);
      classStartNodeIds.sort((a, b) => a - b);
      return {
        source: "bridge_runtime",
        treeVersion: readStringOr(res, "treeVersion") || options.treeVersion || "runtime",
        nodes,
        jewelSockets,
        keystones,
        classStartNodeIds,
      };
    }
  } catch {
    // Fallback to TreeData/<ver>/tree.lua on disk.
  }

  const effEngine = options.engineDir ?? worker.engineDir;
  if (effEngine !== undefined) {
    const fromLua = loadTreeTopologyFromEngineDir(effEngine, options.treeVersion);
    if (fromLua !== null) return fromLua;
  }

  return {
    source: "bridge_runtime",
    treeVersion: options.treeVersion ?? "unknown",
    nodes: new Map(),
    jewelSockets: [],
    keystones: [],
    classStartNodeIds: [],
  };
}

export function findNodesInRadius(
  topology: RuntimeTreeTopology,
  centerX: number,
  centerY: number,
  outerRadius: number,
  innerRadius = 0,
): TopologyNode[] {
  const outerSq = outerRadius * outerRadius;
  const innerSq = innerRadius * innerRadius;
  const matched: TopologyNode[] = [];
  for (const node of topology.nodes.values()) {
    if (node.isClassStart || node.isAscendancy) continue;
    const dx = node.x - centerX;
    const dy = node.y - centerY;
    const distSq = dx * dx + dy * dy;
    if (distSq <= outerSq && distSq >= innerSq && distSq > 1e-6) {
      matched.push(node);
    }
  }
  matched.sort((a, b) => a.nodeId - b.nodeId);
  return matched;
}

export function computeShortestPathHops(
  topology: RuntimeTreeTopology,
  startIds: readonly number[],
  targetId: number,
): number | null {
  if (startIds.length === 0 || !topology.nodes.has(targetId)) {
    return null;
  }
  const adj = new Map<number, Set<number>>();
  for (const node of topology.nodes.values()) {
    let setA = adj.get(node.nodeId);
    if (setA === undefined) {
      setA = new Set<number>();
      adj.set(node.nodeId, setA);
    }
    for (const nb of node.neighbors) {
      setA.add(nb);
      let setB = adj.get(nb);
      if (setB === undefined) {
        setB = new Set<number>();
        adj.set(nb, setB);
      }
      setB.add(node.nodeId);
    }
  }

  const visited = new Set<number>();
  const queue: Array<readonly [number, number]> = [];
  for (const sid of startIds) {
    if (sid === targetId) return 0;
    visited.add(sid);
    queue.push([sid, 0]);
  }

  let head = 0;
  while (head < queue.length) {
    const entry = queue[head];
    head += 1;
    if (entry === undefined) break;
    const [cur, dist] = entry;
    const nbs = adj.get(cur);
    if (nbs === undefined) continue;
    for (const nb of nbs) {
      if (nb === targetId) return dist + 1;
      if (!visited.has(nb)) {
        visited.add(nb);
        queue.push([nb, dist + 1]);
      }
    }
  }
  return null;
}
