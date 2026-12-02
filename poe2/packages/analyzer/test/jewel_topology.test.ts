// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeShortestPathHops, parseTreeTopologyFromLua } from "@pob4agents/analyzer";

// The shape of a real TreeData/0_5/tree.lua: keys in alphabetical order, no
// node x/y (positions come from group + orbit + orbitIndex), and most edges
// listed on one end only.
const TREE_LUA = `return {
  constants={
    orbitRadii={ [1]=0, [2]=82, [3]=162 },
    skillsPerOrbit={ [1]=1, [2]=12, [3]=24 }
  },
  groups={
    [1]={ nodes={ [1]=10, [2]=11, [3]=12 }, orbits={ [1]=0, [2]=2 }, x=1000, y=2000 }
  },
  nodes={
    [10]={ connections={ [1]={ id=11, orbit=0 } }, group=1, name="Start", orbit=2, orbitIndex=3, stats={} },
    [11]={ connections={ [1]={ id=12, orbit=-4 } }, group=1, name="Middle", orbit=0, orbitIndex=0,
      options={ ["Other"]={ ascendancyName="Other", isNotable=true } }, stats={} },
    [12]={ connections={}, group=1, isJewelSocket=true, name="Jewel Socket", orbit=1, orbitIndex=6, stats={} }
  }
}`;

describe("@pob4agents/analyzer tree.lua topology", () => {
  it("places a node by its own orbit, not the orbit of its first connection", () => {
    const start = parseTreeTopologyFromLua(TREE_LUA, "0_5").nodes.get(10);
    assert.ok(start !== undefined);
    const angle = (2 * Math.PI * 3) / 24;
    assert.ok(Math.abs(start.x - (1000 + 162 * Math.sin(angle))) < 1e-6);
    assert.ok(Math.abs(start.y - (2000 - 162 * Math.cos(angle))) < 1e-6);
  });

  it("ignores keys inside a node's nested tables", () => {
    const middle = parseTreeTopologyFromLua(TREE_LUA, "0_5").nodes.get(11);
    assert.equal(middle?.isAscendancy, false);
    assert.equal(middle?.isNotable, false);
  });

  it("links every edge in both directions", () => {
    const topo = parseTreeTopologyFromLua(TREE_LUA, "0_5");
    assert.deepEqual(topo.nodes.get(10)?.neighbors, [11]);
    assert.deepEqual(topo.nodes.get(11)?.neighbors, [12, 10]);
    assert.deepEqual(topo.nodes.get(12)?.neighbors, [11]);
    assert.equal(computeShortestPathHops(topo, [12], 10), 2);
  });
});
