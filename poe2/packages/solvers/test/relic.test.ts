// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildRelicTradeQuery,
  isRecord,
  parseRelicPoolDoc,
  RELIC_R10_DISCLOSURE,
  reconstructRelicPlacements,
  solveRelicPool,
  validateRelicAffixes,
} from "@pob4agents/solvers";

function findRepoRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(dir, "tools", "golden-parity", "fixtures"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  throw new Error("Could not locate repository root from test directory");
}

describe("Workload S2 (#24) Sekhema 18-Cell 2D Relic Exact-Cover Solver", () => {
  const repoRoot = findRepoRoot();
  const relicPoolPath = path.join(
    repoRoot,
    "tools",
    "golden-parity",
    "fixtures",
    "workloads",
    "relic_pool_45.json",
  );

  it("matches WORKLOAD_SPEC S2 golden parity bit-for-bit on relic_pool_45.json (bestScore=965, nodes=630442)", () => {
    const raw: unknown = JSON.parse(fs.readFileSync(relicPoolPath, "utf8"));
    const parsed = parseRelicPoolDoc(raw);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) {
      return;
    }

    const result = solveRelicPool(parsed.value);
    assert.equal(result.bestScore, 965);
    assert.equal(result.nodesExplored, 630442);
    assert.equal(result.top5.length, 5);

    if (isRecord(raw) && isRecord(raw.golden)) {
      assert.deepEqual(result.top5, raw.golden.top5);
    }

    let blockedMask = 0;
    for (const c of parsed.value.board.blockedCells) {
      blockedMask |= 1 << c;
    }
    for (const layout of result.top5) {
      const coords = reconstructRelicPlacements(
        parsed.value.board,
        parsed.value.relics,
        layout.relicIds,
      );
      assert.notEqual(
        coords,
        null,
        `Failed to reconstruct coordinates for ${layout.relicIds.join(",")}`,
      );
      if (coords === null) {
        continue;
      }
      let occ = 0;
      let cells = 0;
      for (const p of coords) {
        assert.equal((p.cellMask & blockedMask) === 0, true);
        assert.equal((p.cellMask & occ) === 0, true, "Relic placements must not overlap");
        occ |= p.cellMask;
        cells += p.width * p.height;
      }
      assert.equal(cells, layout.cellsUsed);
      assert.equal(cells, 18);
    }
  });

  it("validates size-isolated affix pools with R-10 DropChance=1 disclosure", () => {
    const raw: unknown = JSON.parse(fs.readFileSync(relicPoolPath, "utf8"));
    const parsed = parseRelicPoolDoc(raw);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) {
      return;
    }
    for (const relic of parsed.value.relics) {
      const check = validateRelicAffixes(relic);
      assert.equal(
        check.valid,
        true,
        `Relic ${relic.id} should be valid: ${check.issues.join("; ")}`,
      );
      assert.equal(check.weightDisclosure, RELIC_R10_DISCLOSURE);
    }

    const badGeom = validateRelicAffixes({
      id: "BAD_GEOM",
      width: 2,
      height: 3,
      score: 50,
      tags: ["honour_res"],
    });
    assert.equal(badGeom.valid, false);
    assert.equal(badGeom.shapeKey, null);

    const badTag = validateRelicAffixes({
      id: "BAD_TAG",
      width: 1,
      height: 2,
      score: 50,
      tags: ["fountain"],
    });
    assert.equal(badTag.valid, false);
    assert.ok(badTag.issues.some((i) => i.includes("size-isolated")));
  });

  it("builds tri-realm securable Trade2 shortlinks for Sekhema relics", () => {
    const cn = buildRelicTradeQuery({
      realm: "cn",
      league: "Dawn of the Hunt",
      shapeKey: "urn_1x2",
      statFilters: [{ id: "explicit.stat_1234", min: 35 }],
      maxPrice: 25,
      priceCurrency: "exalted",
    });
    assert.equal(cn.queryPayload.query.status.option, "securable");
    assert.equal(cn.queryPayload.query.type, "古瓮圣物");
    assert.equal(
      cn.queryPayload.query.filters.type_filters.filters.category.option,
      "sanctum.relic",
    );
    assert.ok(cn.tradeUrl.startsWith("https://poe.game.qq.com/trade2/search/poe2/"));
    assert.ok(cn.weightDisclosure.includes("DropChance=1"));

    const tw = buildRelicTradeQuery({
      realm: "tw",
      league: "Standard",
      shapeKey: "coffer_2x2",
    });
    assert.equal(tw.localBase, "寶箱聖物");
    assert.equal(tw.queryPayload.query.status.option, "securable");
  });
});
