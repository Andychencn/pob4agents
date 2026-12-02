// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import type { AnalyzerWorker } from "@pob4agents/analyzer";
import {
  effectiveAttrDeficits,
  parseRuneInstillCatalog,
  type RuneInstillCatalog,
} from "@pob4agents/solvers";
import { runLiveFixGaps } from "../src/daemon/live_rebalance.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = path.resolve(
  HERE,
  "../../../../oracle/src/pob2_cli/data/rune_instill_catalog.json.gz",
);

function loadRealCatalog(): RuneInstillCatalog {
  const raw: unknown = JSON.parse(zlib.gunzipSync(fs.readFileSync(CATALOG_PATH)).toString("utf8"));
  const res = parseRuneInstillCatalog(raw);
  assert.equal(res.ok, true);
  if (!res.ok) {
    throw new Error("failed to parse rune instill catalog");
  }
  return res.value;
}

describe("runLiveFixGaps live baseline extraction & CoW verification", () => {
  it("reads real Str/Dex/Int/Req/Res stats, excludes Charms, strips legacy duplicated runes, and verifies CoW rollback", async () => {
    const catalog = loadRealCatalog();
    let charmDeactivated = false;
    let bodyStripped = false;
    let cowToken = 0;
    let requestCount = 0;

    const bodyRaw = [
      "Rarity: RARE",
      "Test Armour",
      "Brigandine",
      "Sockets: S S",
      "Rune: Glacial Rune",
      "Rune: Glacial Rune",
      "Implicits: 2",
      "{enchant}{rune}+14% to Cold Resistance",
      "{enchant}{rune}+14% to Cold Resistance",
      "Sockets: S S",
      "Rune: Glacial Rune",
      "Rune: Glacial Rune",
      "Implicits: 2",
      "+80 to maximum Life",
    ].join("\n");

    const worker: AnalyzerWorker = {
      slotName: "main",
      lastGoodCode: null,
      hasLoadedBuild: true,
      isAlive: () => true,
      getGeneration: () => 1,
      getRequestCount: () => requestCount,
      getCaps: () => ({ cowSnapshot: true }),
      async call(
        method: string,
        params: Readonly<Record<string, unknown>> = {},
      ): Promise<Record<string, unknown>> {
        requestCount += 1;
        switch (method) {
          case "get_build_info":
            return { level: 88, ascendClassName: "Witchhunter" };
          case "list_items":
            return {
              items: [
                {
                  id: 1,
                  name: "Test Armour",
                  baseName: "Brigandine",
                  type: "Body Armour",
                  rarity: "RARE",
                },
                {
                  id: 2,
                  name: "Ruby Charm",
                  baseName: "Ruby Charm",
                  type: "Charm",
                  rarity: "MAGIC",
                },
              ],
              slots: [
                { name: "Body Armour", selItemId: 1 },
                { name: "Charm 1", selItemId: 2, active: true },
              ],
            };
          case "item_raw":
            return params.id === 1
              ? { raw: bodyRaw }
              : { raw: "Rarity: MAGIC\nRuby Charm\nImplicits: 0" };
          case "get_tree_state":
            return { allocatedNodes: [1001, 1002], overrides: { "1001": 1, "1002": 2 } };
          case "tree_data":
            return {
              nodes: {
                "1001": { attribute: true, x: 100, y: 100 },
                "1002": { attribute: true, x: 200, y: 200 },
              },
            };
          case "get_weapon_set_state":
            return {
              hashOverrides: { "1001": 1, "1002": 2 },
              nodeModes: {},
              weaponSet1Nodes: [],
              weaponSet2Nodes: [],
            };
          case "cow_snapshot":
            cowToken += 1;
            return { snapId: `snap_${cowToken}` };
          case "cow_restore":
            charmDeactivated = false;
            bodyStripped = false;
            return { ok: true };
          case "set_slot_active":
            if (params.active === false) {
              charmDeactivated = true;
            }
            return { ok: true };
          case "add_item":
            bodyStripped = true;
            return { ok: true };
          case "get_stats": {
            const coldTotal = bodyStripped ? 66 : 94;
            const fireTotal = charmDeactivated ? 99 : 115;
            return {
              stats: {
                CombinedDPS: 5900,
                TotalEHP: 6400,
                Life: 2500,
                EnergyShield: 280,
                Str: 107,
                Dex: 111,
                Int: 84,
                ReqStr: 98,
                ReqDex: 82,
                ReqInt: 120,
                FireResist: 75,
                FireResistMax: 75,
                FireResistTotal: fireTotal,
                FireResistOverCap: fireTotal - 75,
                ColdResist: Math.min(75, coldTotal),
                ColdResistMax: 75,
                ColdResistTotal: coldTotal,
                ColdResistOverCap: Math.max(0, coldTotal - 75),
                LightningResist: 75,
                LightningResistMax: 75,
                LightningResistTotal: 84,
                LightningResistOverCap: 9,
                ChaosResist: 0,
                ChaosResistMax: 75,
                Spirit: 100,
                SpiritUnreserved: 40,
              },
            };
          }
          default:
            return {};
        }
      },
    };

    const report = await runLiveFixGaps(worker, catalog, {
      overcapTarget: 15,
      chaosTarget: 0,
    });

    assert.equal(report.evalMode, "live_cow");
    assert.equal(report.cowRollbackVerified, true);
    assert.equal(report.before.strVal, 107);
    assert.equal(report.before.dexVal, 111);
    assert.equal(report.before.intVal, 84);
    assert.equal(report.before.reqInt, 120);
    assert.equal(report.before.fireTotal, 99);
    assert.equal(report.before.coldTotal, 94);
    assert.equal(report.before.lightningTotal, 84);
    assert.deepEqual(effectiveAttrDeficits(report.before), { str: 0, dex: 0, int: 36 });
    assert.ok(report.warnings.some((w) => w.includes("Charm")));
  });
});
