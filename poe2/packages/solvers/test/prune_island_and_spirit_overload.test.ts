// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseRuneInstillCatalog,
  pruneNodes,
  rankRunesOffline,
  statSnapshotFromPobStats,
  type TreeGraph,
  type TreeNode,
} from "@pob4agents/solvers";

function makeBoundCatalog() {
  const parsed = parseRuneInstillCatalog({
    runes: [
      {
        name: "Kolr's Hunt",
        kind: "rune",
        is_socket_bound: true,
        slots: { gloves: { stats: ["6% increased Attack Speed"], is_socket_bound: true } },
      },
      {
        name: "Serle's Triumph",
        kind: "rune",
        is_socket_bound: true,
        slots: { gloves: { stats: ["+15 to Dexterity"], is_socket_bound: true } },
      },
      {
        name: "Idol of Sirrius",
        kind: "idol",
        is_socket_bound: false,
        slots: { gloves: { stats: ["+10% increased Attack Speed"] } },
      },
    ],
    emotions: [],
    instills: [],
    spirit_supports: [],
  });
  assert.equal(parsed.ok, true);
  return parsed.value;
}

function makeNode(
  id: number,
  name: string,
  kind: TreeNode["kind"],
  neighbors: readonly number[],
  isClassStart = false,
): TreeNode {
  return {
    id,
    name,
    kind,
    isAscendancy: false,
    isClassStart,
    isAscendancyStart: false,
    isJewelSocket: false,
    groupId: 1,
    stats: [],
    neighbors,
  };
}

describe("Tree prune From Nothing islands, metricLoss ordering, bound runes offline & overloaded Spirit", () => {
  it("never cascades disconnected From Nothing island nodes and sorts lowest metricLoss / net gains first", () => {
    const nodes = new Map<number, TreeNode>([
      [1, makeNode(1, "Mercenary Start", "start", [2], true)],
      [2, makeNode(2, "Travel A", "small", [1, 3, 5])],
      [3, makeNode(3, "Travel B", "small", [2, 4])],
      [4, makeNode(4, "Core DPS Notable", "notable", [3])],
      [5, makeNode(5, "Dead Small Node", "small", [2])],
      [21784, makeNode(21784, "Pack Encouragement", "notable", [])],
      [52764, makeNode(52764, "Mystical Rage", "notable", [])],
    ]);
    const graph: TreeGraph = {
      nodes,
      classStartIds: new Set([1]),
      ascendancyStartIds: new Set(),
      goldRespecPrices: [1000],
    };
    const allocatedIds = [1, 2, 3, 4, 5, 21784, 52764];
    const lossMap = new Map<number, number>([
      [2, 500],
      [3, 1200],
      [4, 23906],
      [5, -150],
      [21784, 4000],
      [52764, 8000],
    ]);

    const candidates = pruneNodes({
      graph,
      allocatedIds,
      nodeMetricLoss: lossMap,
      metricName: "CombinedDPS",
      characterLevel: 94,
      limit: 10,
      independentRootIds: new Set([21784, 52764]),
    });

    assert.ok(candidates.length > 0);
    assert.equal(candidates[0]?.nodeId, 5);
    assert.equal(candidates[0]?.metricLoss, -150);
    for (const cand of candidates) {
      if (cand.nodeId !== 21784 && cand.nodeId !== 52764) {
        assert.equal(
          cand.removedClusterIds.includes(21784),
          false,
          `pruning ${cand.nodeId} must not cascade 21784`,
        );
        assert.equal(
          cand.removedClusterIds.includes(52764),
          false,
          `pruning ${cand.nodeId} must not cascade 52764`,
        );
      }
    }

    // Even WITHOUT explicit independentRootIds, baseline-disconnected island nodes are auto-preserved as roots.
    const autoIsland = pruneNodes({
      graph,
      allocatedIds,
      nodeMetricLoss: lossMap,
      metricName: "CombinedDPS",
      characterLevel: 94,
      limit: 10,
    });
    const cand5 = autoIsland.find((c) => c.nodeId === 5);
    assert.deepEqual(cand5?.removedClusterIds, [5]);
  });

  it("returns 0 candidates and locked warning from rankRunesOffline when all item sockets are isSocketBound", () => {
    const catalog = makeBoundCatalog();
    const glovesRaw = [
      "Rarity: RARE",
      "Empyrean Touch",
      "War Wraps",
      "Sockets: S S",
      "Rune: Kolr's Hunt",
      "Rune: Serle's Triumph",
    ].join("\n");

    const rep = rankRunesOffline({ catalog, itemType: "Gloves", rawItemText: glovesRaw });
    assert.equal(rep.evaluatedCount, 0);
    assert.equal(rep.topCandidates.length, 0);
    assert.ok(rep.warnings.some((w) => w.includes("[socket-bound-locked]")));
  });

  it("unclamps effective spiritReserved when PoB2 reports overloaded negative SpiritUnreserved", () => {
    const snap = statSnapshotFromPobStats({
      Spirit: 150,
      SpiritReserved: 150,
      SpiritUnreserved: -95,
    });
    assert.equal(snap.spiritTotal, 150);
    assert.equal(snap.spiritReserved, 245);
    assert.equal(snap.spiritUnreserved, -95);
  });
});
