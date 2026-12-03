// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyRunesToItemRaw,
  parseRuneInstillCatalog,
  pruneNodes,
  rankRunesOffline,
  resolveItemAugmentTypes,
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
  it("preserves explicit From Nothing roots on unrelated prunes, cascades J -> N1 -> N2 when pruning J, and sorts lowest metricLoss first", () => {
    const nodes = new Map<number, TreeNode>([
      [1, makeNode(1, "Mercenary Start", "start", [2], true)],
      [2, makeNode(2, "Travel A", "small", [1, 3, 5])],
      [3, makeNode(3, "Travel B", "small", [2, 4])],
      [4, makeNode(4, "Core DPS Notable", "notable", [3])],
      [5, makeNode(5, "Dead Small Node", "small", [2])],
      [21784, makeNode(21784, "Pack Encouragement", "notable", [])],
      [52764, makeNode(52764, "Mystical Rage", "notable", [52765])],
      [52765, makeNode(52765, "Island Branch N1", "small", [52764, 52766])],
      [52766, makeNode(52766, "Island Branch N2", "notable", [52765])],
    ]);
    const graph: TreeGraph = {
      nodes,
      classStartIds: new Set([1]),
      ascendancyStartIds: new Set(),
      goldRespecPrices: [1000],
    };
    const allocatedIds = [1, 2, 3, 4, 5, 21784, 52764, 52765, 52766];
    const lossMap = new Map<number, number>([
      [2, 500],
      [3, 1200],
      [4, 23906],
      [5, -150],
      [21784, 4000],
      [52764, 3000],
      [52765, 100],
      [52766, 900],
    ]);

    const candidates = pruneNodes({
      graph,
      allocatedIds,
      nodeMetricLoss: lossMap,
      metricName: "CombinedDPS",
      characterLevel: 94,
      limit: 20,
      independentRootIds: new Set([21784, 52764]),
    });

    assert.ok(candidates.length > 0);
    assert.equal(candidates[0]?.nodeId, 5);
    assert.equal(candidates[0]?.metricLoss, -150);

    // Pruning unrelated node 5 must NEVER cascade From Nothing roots or their children.
    const cand5 = candidates.find((c) => c.nodeId === 5);
    assert.deepEqual(cand5?.removedClusterIds, [5]);

    // Pruning From Nothing root J (52764) MUST cascade multi-hop extensions [52764, 52765, 52766] and sum their loss.
    const candJ = candidates.find((c) => c.nodeId === 52764);
    assert.deepEqual(candJ?.removedClusterIds, [52764, 52765, 52766]);
    assert.equal(candJ?.pointsFreed, 3);
    assert.equal(candJ?.metricLoss, 4000);
  });

  it("enforces case-insensitive & multiplicity-aware isSocketBound checks in resolveItemAugmentTypes and applyRunesToItemRaw", () => {
    const catalog = makeBoundCatalog();
    const dupBoundGloves = [
      "Rarity: RARE",
      "Twin Lock",
      "War Wraps",
      "Sockets: S S",
      "Rune: kolr's hunt",
      "Rune: Kolr's Hunt",
      "Implicits: 0",
      "+50 to maximum Life",
    ].join("\n");

    const parity = resolveItemAugmentTypes({
      itemType: "Gloves",
      rawText: dupBoundGloves,
      socketBoundNames: catalog.socketBoundNames,
    });
    assert.deepEqual(parity.lockedSocketIndices, [0, 1]);

    // Trying to replace 1 of 2 identical bound runes MUST be rejected by multiplicity check.
    const overwriteOne = applyRunesToItemRaw(
      dupBoundGloves,
      ["Kolr's Hunt", "Idol of Sirrius"],
      catalog,
      { itemType: "Gloves", allowOverwriteBound: false },
    );
    assert.equal(overwriteOne.ok, false);

    // Preserving both copies (even with mixed casing) succeeds.
    const keepBoth = applyRunesToItemRaw(dupBoundGloves, ["kolr's hunt", "Kolr's Hunt"], catalog, {
      itemType: "Gloves",
      allowOverwriteBound: false,
    });
    assert.equal(keepBoth.ok, true);
  });

  it("emits [socket-bound-locked] on all-locked and [socket-bound-partial] on partially-locked items in rankRunesOffline", () => {
    const catalog = makeBoundCatalog();
    const allLocked = [
      "Rarity: RARE",
      "Empyrean Touch",
      "War Wraps",
      "Sockets: S S",
      "Rune: Kolr's Hunt",
      "Rune: Serle's Triumph",
    ].join("\n");

    const repLocked = rankRunesOffline({ catalog, itemType: "Gloves", rawItemText: allLocked });
    assert.equal(repLocked.evaluatedCount, 0);
    assert.equal(repLocked.topCandidates.length, 0);
    assert.ok(repLocked.warnings.some((w) => w.includes("[socket-bound-locked]")));

    const partialLocked = [
      "Rarity: RARE",
      "Half Locked",
      "War Wraps",
      "Sockets: S S",
      "Rune: Kolr's Hunt",
      "Rune: Idol of Sirrius",
    ].join("\n");
    const repPartial = rankRunesOffline({
      catalog,
      itemType: "Gloves",
      rawItemText: partialLocked,
    });
    assert.ok(repPartial.evaluatedCount > 0);
    assert.ok(repPartial.warnings.some((w) => w.includes("[socket-bound-partial]")));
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
