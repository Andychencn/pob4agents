// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import { extractLuaTableBody } from "./lua_table_parser.js";
import { findTreeLua, parseClassSpecsFromLua } from "./tree_runtime.js";

const LUA_NODE_ENTRY_RE = /\[\s*(\d+)\s*\]\s*=\s*\{/g;
const LUA_CONN_ID_RE = /(?:\[\s*"id"\s*\]|\bid\b)\s*=\s*(\d+)/g;
const LUA_INT_TOKEN_RE = /\b(\d+)\b/g;
const LUA_QUOTED_STR_RE = /"([^"]+)"/g;
const LUA_CLASS_START_IDX_RE = /(?:\[\s*"classStartIndex"\s*\]|\bclassStartIndex\b)\s*=\s*(\d+)/;
const LUA_ASC_START_RE = /(?:\[\s*"isAscendancyStart"\s*\]|\bisAscendancyStart\b)\s*=\s*true\b/;
const LUA_MASTERY_RE = /(?:\[\s*"isMastery"\s*\]|\bisMastery\b)\s*=\s*true\b/;
const LUA_ASC_NAME_RE = /(?:\[\s*"ascendancyName"\s*\]|\bascendancyName\b)\s*=\s*"([^"]*)"/;

export interface TreeGraphData {
  readonly validNodeIds: ReadonlySet<number>;
  readonly adjacency: ReadonlyMap<number, readonly number[]>;
  readonly classStartByName: ReadonlyMap<string, readonly number[]>;
  readonly classStartById: ReadonlyMap<number, readonly number[]>;
  readonly ascendancyStartByName: ReadonlyMap<string, readonly number[]>;
  readonly allAscendancyStartIds: ReadonlySet<number>;
  readonly masteryNodeIds: ReadonlySet<number>;
  readonly ascendancyNodeIds: ReadonlySet<number>;
}

export interface DisconnectedTreeNodesResult {
  readonly requestedNodeCount: number;
  readonly connectedNodeCount: number;
  readonly disconnectedNodesDropped: number;
  readonly droppedNodeIds: readonly number[];
}

export interface FindDisconnectedNodesOptions {
  readonly className?: string | undefined;
  readonly classId?: number | undefined;
  readonly ascendClassName?: string | undefined;
}

interface CachedTreeGraphEntry {
  readonly mtimeMs: number;
  readonly graph: TreeGraphData;
}

const treeGraphCache = new Map<string, CachedTreeGraphEntry>();

function addAdjacencyEdge(adj: Map<number, Set<number>>, a: number, b: number): void {
  if (a === b) {
    return;
  }
  let setA = adj.get(a);
  if (setA === undefined) {
    setA = new Set<number>();
    adj.set(a, setA);
  }
  setA.add(b);
  let setB = adj.get(b);
  if (setB === undefined) {
    setB = new Set<number>();
    adj.set(b, setB);
  }
  setB.add(a);
}

function addMapSetEntry<K>(map: Map<K, Set<number>>, key: K, value: number): void {
  let set = map.get(key);
  if (set === undefined) {
    set = new Set<number>();
    map.set(key, set);
  }
  set.add(value);
}

function findMatchingBraceEnd(source: string, braceStart: number): number {
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = braceStart; i < source.length; i += 1) {
    const ch = source[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function extractNodeNeighbors(block: string): number[] {
  const neighbors: number[] = [];
  const connBody = extractLuaTableBody(block, "connections");
  if (connBody !== null) {
    LUA_CONN_ID_RE.lastIndex = 0;
    let m = LUA_CONN_ID_RE.exec(connBody);
    while (m !== null) {
      if (m[1] !== undefined) {
        neighbors.push(Number.parseInt(m[1], 10));
      }
      m = LUA_CONN_ID_RE.exec(connBody);
    }
  }
  for (const field of ["out", "in"] as const) {
    const listBody = extractLuaTableBody(block, field);
    if (listBody === null) {
      continue;
    }
    LUA_INT_TOKEN_RE.lastIndex = 0;
    let m = LUA_INT_TOKEN_RE.exec(listBody);
    while (m !== null) {
      if (m[1] !== undefined) {
        neighbors.push(Number.parseInt(m[1], 10));
      }
      m = LUA_INT_TOKEN_RE.exec(listBody);
    }
  }
  return neighbors;
}

function freezeNumberSetMap<K>(src: Map<K, Set<number>>): Map<K, readonly number[]> {
  const out = new Map<K, readonly number[]>();
  for (const [k, s] of src.entries()) {
    out.set(
      k,
      [...s].sort((a, b) => a - b),
    );
  }
  return out;
}

/**
 * Parse passive-tree graph adjacency, class start nodes, and ascendancy start nodes from PoB2 `tree.lua`.
 */
export function parseTreeGraphFromLua(treeLuaText: string): TreeGraphData {
  const nodesBody = extractLuaTableBody(treeLuaText, "nodes", { topLevelReturn: true });
  const validNodeIds = new Set<number>();
  const adjMut = new Map<number, Set<number>>();
  const classStartByNameMut = new Map<string, Set<number>>();
  const classStartByIdMut = new Map<number, Set<number>>();
  const ascStartByNameMut = new Map<string, Set<number>>();
  const allAscendancyStartIds = new Set<number>();
  const masteryNodeIds = new Set<number>();
  const ascendancyNodeIds = new Set<number>();

  if (nodesBody === null) {
    return {
      validNodeIds,
      adjacency: new Map(),
      classStartByName: new Map(),
      classStartById: new Map(),
      ascendancyStartByName: new Map(),
      allAscendancyStartIds,
      masteryNodeIds,
      ascendancyNodeIds,
    };
  }

  const classIdByName = new Map<string, number>();
  for (const entry of parseClassSpecsFromLua(treeLuaText)) {
    if (entry.ascendancyName.length === 0) {
      classIdByName.set(entry.className.toLowerCase(), entry.classId);
    }
  }

  let pos = 0;
  const len = nodesBody.length;
  while (pos < len) {
    LUA_NODE_ENTRY_RE.lastIndex = pos;
    const match = LUA_NODE_ENTRY_RE.exec(nodesBody);
    if (match === null || match[1] === undefined) {
      break;
    }
    const nodeId = Number.parseInt(match[1], 10);
    const braceStart = match.index + match[0].length - 1;
    const endIdx = findMatchingBraceEnd(nodesBody, braceStart);
    if (endIdx < 0) {
      break;
    }

    const block = nodesBody.slice(braceStart + 1, endIdx);
    validNodeIds.add(nodeId);

    for (const neighbor of extractNodeNeighbors(block)) {
      addAdjacencyEdge(adjMut, nodeId, neighbor);
    }

    if (LUA_MASTERY_RE.test(block)) {
      masteryNodeIds.add(nodeId);
    }

    const ascName = LUA_ASC_NAME_RE.exec(block)?.[1]?.trim() ?? "";
    if (ascName.length > 0) {
      ascendancyNodeIds.add(nodeId);
    }
    if (LUA_ASC_START_RE.test(block)) {
      allAscendancyStartIds.add(nodeId);
      if (ascName.length > 0) {
        addMapSetEntry(ascStartByNameMut, ascName.toLowerCase(), nodeId);
      }
    }

    const classesStartBody = extractLuaTableBody(block, "classesStart");
    if (classesStartBody !== null) {
      LUA_QUOTED_STR_RE.lastIndex = 0;
      let cm = LUA_QUOTED_STR_RE.exec(classesStartBody);
      while (cm !== null) {
        const clsKey = (cm[1] ?? "").trim().toLowerCase();
        if (clsKey.length > 0) {
          addMapSetEntry(classStartByNameMut, clsKey, nodeId);
          const mappedId = classIdByName.get(clsKey);
          if (mappedId !== undefined) {
            addMapSetEntry(classStartByIdMut, mappedId, nodeId);
          }
        }
        cm = LUA_QUOTED_STR_RE.exec(classesStartBody);
      }
    }

    const csiMatch = LUA_CLASS_START_IDX_RE.exec(block);
    if (csiMatch?.[1] !== undefined) {
      addMapSetEntry(classStartByIdMut, Number.parseInt(csiMatch[1], 10), nodeId);
    }

    pos = endIdx + 1;
  }

  return {
    validNodeIds,
    adjacency: freezeNumberSetMap(adjMut),
    classStartByName: freezeNumberSetMap(classStartByNameMut),
    classStartById: freezeNumberSetMap(classStartByIdMut),
    ascendancyStartByName: freezeNumberSetMap(ascStartByNameMut),
    allAscendancyStartIds,
    masteryNodeIds,
    ascendancyNodeIds,
  };
}

export function loadTreeGraphFromTree(
  engineDir: string,
  treeVersion?: string | undefined,
): TreeGraphData | null {
  const found = findTreeLua(engineDir, treeVersion);
  if (found === null) {
    return null;
  }
  let mtimeMs = 0;
  try {
    mtimeMs = fs.statSync(found.filePath).mtimeMs;
  } catch {
    return null;
  }
  const cached = treeGraphCache.get(found.filePath);
  if (cached !== undefined && cached.mtimeMs === mtimeMs) {
    return cached.graph;
  }
  const graph = parseTreeGraphFromLua(fs.readFileSync(found.filePath, "utf8"));
  if (graph.validNodeIds.size === 0) {
    return null;
  }
  treeGraphCache.set(found.filePath, { mtimeMs, graph });
  return graph;
}

/**
 * Determine which requested passive node IDs are unreachable from the build's class/ascendancy start
 * (or absent from `graph.validNodeIds`), mirroring PoB2 passive-tree pruning on XML load.
 */
export function findDisconnectedPassiveNodes(
  requestedNodeIds: readonly number[],
  graph: TreeGraphData,
  options: FindDisconnectedNodesOptions = {},
): DisconnectedTreeNodesResult {
  const reqSet = new Set<number>();
  for (const nid of requestedNodeIds) {
    if (Number.isInteger(nid) && nid > 0) {
      reqSet.add(nid);
    }
  }
  if (reqSet.size === 0) {
    return {
      requestedNodeCount: 0,
      connectedNodeCount: 0,
      disconnectedNodesDropped: 0,
      droppedNodeIds: [],
    };
  }

  const seeds = new Set<number>();
  const clsKey = (options.className ?? "").trim().toLowerCase();
  if (clsKey.length > 0) {
    for (const id of graph.classStartByName.get(clsKey) ?? []) {
      seeds.add(id);
    }
  }
  if (seeds.size === 0 && options.classId !== undefined) {
    for (const id of graph.classStartById.get(options.classId) ?? []) {
      seeds.add(id);
    }
  }
  if (seeds.size === 0) {
    return {
      requestedNodeCount: reqSet.size,
      connectedNodeCount: reqSet.size,
      disconnectedNodesDropped: 0,
      droppedNodeIds: [],
    };
  }

  const ascKey = (options.ascendClassName ?? "").trim().toLowerCase();
  if (ascKey.length > 0 && ascKey !== "none") {
    for (const id of graph.ascendancyStartByName.get(ascKey) ?? []) {
      seeds.add(id);
    }
  } else {
    for (const id of graph.allAscendancyStartIds) {
      if (reqSet.has(id)) {
        seeds.add(id);
      }
    }
  }

  const allowed = new Set<number>(seeds);
  for (const nid of reqSet) {
    if (graph.validNodeIds.has(nid)) {
      allowed.add(nid);
    }
  }

  const visited = new Set<number>(seeds);
  const queue: number[] = [...seeds];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head];
    head += 1;
    if (cur === undefined) {
      continue;
    }
    for (const next of graph.adjacency.get(cur) ?? []) {
      if (allowed.has(next) && !visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  const droppedNodeIds = [...reqSet].filter((id) => !visited.has(id)).sort((a, b) => a - b);

  return {
    requestedNodeCount: reqSet.size,
    connectedNodeCount: visited.size,
    disconnectedNodesDropped: droppedNodeIds.length,
    droppedNodeIds,
  };
}
