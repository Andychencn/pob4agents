// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  isRecord,
  isUnknownArray,
  ownValue,
  readOptionalBoolean,
  readOptionalNumber,
  readOptionalString,
  xmlToShareCode,
} from "@pob4agents/core";
import {
  BridgeClient,
  buildEngineLaunchSpec,
  isValidEngineDir,
  loadTreeNodeCatalog,
  locatePoe2Assets,
  type SnapshotWorker,
  statDrift,
  withCowSnapshot,
} from "@pob4agents/lua-bridge";
import { digestFromStats, verifyBuildRestored } from "../src/snapshot/index.js";

const LIVE_POE2_RANGER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" targetVersion="0_1" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1"/>
  <Tree activeSpec="1">
    <Spec treeVersion="0_5" classId="2" ascendClassId="1" nodes="50459"/>
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" slot="Weapon 1" mainActiveSkill="1">
        <Gem nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: RARE
Tempest Bow
Gemini Bow
Quality: 20
Implicits: 0
Adds 20 to 40 Physical Damage
</Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1"/>
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1" title="Default"/>
  </Config>
</PathOfBuilding2>`;

function resolveLiveEngineDir(): string {
  const candidates = [process.env.POB2_ENGINE_DIR, process.env.POB2_ROOT];
  for (const raw of candidates) {
    const trimmed = raw?.trim() ?? "";
    if (trimmed.length > 0 && isValidEngineDir(trimmed)) {
      return trimmed;
    }
  }
  return "";
}

function asSnapshotWorker(client: BridgeClient): SnapshotWorker {
  return {
    slotName: client.slotName,
    get lastGoodCode() {
      return client.lastGoodCode;
    },
    set lastGoodCode(v: string | null) {
      client.lastGoodCode = v;
    },
    get hasLoadedBuild() {
      return client.hasLoadedBuild;
    },
    set hasLoadedBuild(v: boolean) {
      client.hasLoadedBuild = v;
    },
    isAlive: () => client.isAlive(),
    getGeneration: () => client.getGeneration(),
    getRequestCount: () => client.getRequestCount(),
    getCaps: () => client.getCaps(),
    call: (method, params, timeoutMs) => client.call(method, params, timeoutMs),
    callBatch: (calls, timeoutMs) => client.callBatch(calls, timeoutMs),
  };
}

function runRedTextProbeInRealLuajit(
  engineDir: string,
  runtimeDir: string,
): Record<string, unknown> {
  const harnessDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-redtext-moddb-nil-"));
  try {
    const assets = locatePoe2Assets();
    const probePath = path.join(assets.luaDir, "red_text_probe.lua").replaceAll("\\", "/");
    const runnerScript = `
local game_dir = (arg and arg[1] or "."):gsub("\\\\", "/")
package.path = game_dir .. "/lua/?.lua;" .. game_dir .. "/?.lua;" .. (package.path or "")
local dkjson = require("dkjson")
local mode = os.getenv("POB2_TEST_MODDB_MODE") or "nil"
package.loaded.pob_host = {
  now_ms = function() return 0 end,
  get_build = function()
    local mod_db = nil
    if mode == "true" then
      mod_db = { Flag = function() return true end, Override = function() return nil end, Sum = function() return 0 end }
    elseif mode == "false" then
      mod_db = { Flag = function() return false end, Override = function() return nil end, Sum = function() return 0 end }
    end
    return {
      calcsTab = { mainEnv = { player = { output = {}, modDB = mod_db } } },
      itemsTab = { items = {}, slots = {}, activeItemSet = {} },
      spec = { allocNodes = {} },
      configTab = {},
      skillsTab = { socketGroupList = {} },
    }
  end,
}
local probe_mod = dofile(${JSON.stringify(probePath)})
local res = probe_mod.rpc_handlers.red_text_probe({})
io.stdout:write(dkjson.encode(res), "\\n")
io.stdout:flush()
`;
    fs.writeFileSync(path.join(harnessDir, "headless_runner.lua"), runnerScript, "utf8");
    const runMode = (mode: "nil" | "true" | "false"): Record<string, unknown> => {
      const spec = buildEngineLaunchSpec({
        engineDir,
        runtimeDir,
        luaDir: harnessDir,
        slotName: `redtext-${mode}`,
        env: { ...process.env, POB2_TEST_MODDB_MODE: mode },
      });
      const out = execFileSync(spec.exe, [...spec.args], {
        cwd: spec.cwd,
        env: spec.env,
        encoding: "utf8",
        timeout: 20_000,
      }).trim();
      const parsed: unknown = JSON.parse(out);
      assert.equal(isRecord(parsed), true, `expected JSON object for mode=${mode}`);
      return isRecord(parsed) ? parsed : {};
    };
    return {
      whenNil: runMode("nil"),
      whenTrue: runMode("true"),
      whenFalse: runMode("false"),
    };
  } finally {
    fs.rmSync(harnessDir, { recursive: true, force: true });
  }
}

async function verifyCowDerivedIsolation(
  client: BridgeClient,
  worker: SnapshotWorker,
): Promise<void> {
  const baseStatsRes = await client.call("get_stats", {}, 20_000);
  const baseStats = isRecord(baseStatsRes.stats) ? baseStatsRes.stats : {};
  const baseTribute = readOptionalNumber(baseStats, "Tribute") ?? 0;
  const baseDevotion = readOptionalNumber(baseStats, "Devotion") ?? 0;
  const baseLife = readOptionalNumber(baseStats, "Life") ?? 0;
  assert.ok(baseLife > 0, `expected positive baseline Life, got ${baseLife}`);

  const snapRes = await client.call(
    "cow_snapshot",
    { isolateDerivedStats: ["Tribute", "Devotion"] },
    15_000,
  );
  const snapId = readOptionalString(snapRes, "snapId");
  assert.ok(snapId && snapId.length > 0, "expected non-empty snapId");

  await client.call("set_build_field", { field: "level", value: 95 }, 15_000);
  await client.call(
    "set_custom_mods",
    { text: "+15 to Tribute\n+10 to Devotion", list: [] },
    15_000,
  );
  const mutatedStatsRes = await client.call("get_stats", {}, 20_000);
  const mutatedStats = isRecord(mutatedStatsRes.stats) ? mutatedStatsRes.stats : {};
  assert.equal(readOptionalNumber(mutatedStats, "Tribute"), baseTribute + 15);
  assert.equal(readOptionalNumber(mutatedStats, "Devotion"), baseDevotion + 10);

  const restoreRes = await client.call(
    "cow_restore",
    { snapId, clearDerivedStats: ["Tribute", "Devotion"], drop: true },
    20_000,
  );
  assert.equal(readOptionalBoolean(restoreRes, "ok"), true);

  const clearRes = await client.call(
    "clear_derived_cache",
    {
      stats: ["Tribute", "Devotion"],
      baseline: { Tribute: baseTribute, Devotion: baseDevotion },
    },
    20_000,
  );
  assert.equal(readOptionalBoolean(clearRes, "ok"), true);
  assert.equal(readOptionalBoolean(clearRes, "matchesBaseline"), true);
  const clearedValues = isRecord(clearRes.values) ? clearRes.values : {};
  assert.equal(readOptionalNumber(clearedValues, "Tribute"), baseTribute);
  assert.equal(readOptionalNumber(clearedValues, "Devotion"), baseDevotion);

  const cowTx = await withCowSnapshot(
    worker,
    async (w) => {
      await w.call("set_build_field", { field: "level", value: 94 });
      await w.call("set_custom_mods", { text: "+12 to Tribute", list: [] });
      return { mutated: true };
    },
    { apply: false },
  );
  assert.equal(cowTx.verified, true);
  assert.equal(cowTx.restoreFallback, undefined);
}

async function verifyDirectCalcParity(client: BridgeClient, worker: SnapshotWorker): Promise<void> {
  const freshStatsRes = await client.call("get_stats", {}, 20_000);
  const freshInfoRes = await client.call("get_build_info", {}, 20_000);
  const directRes = await client.call("direct_calc", {}, 20_000);

  const expectedStats = isRecord(freshStatsRes.stats) ? freshStatsRes.stats : {};
  const directStats = isRecord(directRes.stats) ? directRes.stats : {};
  assert.deepEqual(statDrift(expectedStats, directStats), []);
  assert.equal(readOptionalNumber(directRes, "count"), readOptionalNumber(freshStatsRes, "count"));

  const directPoints = isRecord(directRes.points) ? directRes.points : {};
  const infoPoints = isRecord(freshInfoRes.points) ? freshInfoRes.points : {};
  assert.equal(readOptionalNumber(directPoints, "used"), readOptionalNumber(infoPoints, "used"));

  const directSkillFlags = isRecord(directRes.skillFlags) ? directRes.skillFlags : undefined;
  assert.ok(directSkillFlags !== undefined, "expected skillFlags object from direct_calc");

  const digestWithFlags = digestFromStats(expectedStats, {
    buildInfo: freshInfoRes,
    skillFlags: directSkillFlags,
  });
  const verifiedDirect = await verifyBuildRestored(worker, digestWithFlags);
  assert.equal(verifiedDirect.verified, true, verifiedDirect.detail);
}

async function verifyRuntimeTreeTopology(
  client: BridgeClient,
  liveEngineDir: string,
): Promise<void> {
  const topoRes = await client.call("get_tree_topology", {}, 30_000);
  const treeVer = readOptionalString(topoRes, "treeVersion");
  assert.ok(treeVer && treeVer.length > 0, "expected non-empty treeVersion");
  const rawNodes = ownValue(topoRes, "nodes");
  assert.equal(isUnknownArray(rawNodes), true, "expected nodes array");
  const nodeList = isUnknownArray(rawNodes) ? rawNodes : [];
  assert.ok(nodeList.length > 1000, `expected >1000 tree nodes, got ${nodeList.length}`);
  assert.equal(readOptionalNumber(topoRes, "nodeCount"), nodeList.length);

  const nodeMap = new Map<number, Readonly<Record<string, unknown>>>();
  const jewelSocketIds: number[] = [];
  let keystoneCount = 0;
  let classStartCount = 0;
  for (const item of nodeList) {
    assert.equal(isRecord(item), true);
    if (!isRecord(item)) continue;
    const id = readOptionalNumber(item, "id");
    assert.ok(id !== undefined && Number.isInteger(id) && id > 0);
    const x = readOptionalNumber(item, "x");
    const y = readOptionalNumber(item, "y");
    assert.ok(x !== undefined && Number.isFinite(x));
    assert.ok(y !== undefined && Number.isFinite(y));
    assert.equal(typeof ownValue(item, "name"), "string");
    assert.notEqual(readOptionalString(item, "type"), "OnlyImage");
    assert.equal(typeof ownValue(item, "isJewelSocket"), "boolean");
    assert.equal(typeof ownValue(item, "isKeystone"), "boolean");
    assert.equal(typeof ownValue(item, "isNotable"), "boolean");
    assert.equal(typeof ownValue(item, "isClassStart"), "boolean");
    assert.equal(typeof ownValue(item, "isAscendancyStart"), "boolean");
    assert.equal(typeof ownValue(item, "isAscendancy"), "boolean");
    assert.equal(typeof ownValue(item, "group"), "number");
    assert.equal(isUnknownArray(ownValue(item, "stats")), true);
    assert.equal(isUnknownArray(ownValue(item, "neighbors")), true);
    nodeMap.set(id, item);
    if (readOptionalBoolean(item, "isJewelSocket") === true) jewelSocketIds.push(id);
    if (readOptionalBoolean(item, "isKeystone") === true) keystoneCount += 1;
    if (readOptionalBoolean(item, "isClassStart") === true) classStartCount += 1;
  }
  assert.ok(jewelSocketIds.length > 0, "expected jewel sockets in runtime topology");
  assert.ok(keystoneCount > 0, "expected keystones in runtime topology");
  assert.ok(classStartCount >= 6, `expected class start nodes, got ${classStartCount}`);

  for (const [id, rec] of nodeMap) {
    const nbs = ownValue(rec, "neighbors");
    if (!isUnknownArray(nbs)) continue;
    for (const nb of nbs) {
      assert.equal(typeof nb === "number" && nodeMap.has(nb) && nb !== id, true);
    }
  }

  const diskCatalog = loadTreeNodeCatalog(liveEngineDir, treeVer);
  if (diskCatalog !== null) {
    const diskJewelSockets: number[] = [];
    for (const meta of diskCatalog.values()) {
      if (meta.isJewelSocket && !meta.isAscendancy && meta.name.toLowerCase() !== "charm socket") {
        diskJewelSockets.push(meta.nodeId);
      }
    }
    assert.deepEqual(
      [...jewelSocketIds].sort((a, b) => a - b),
      diskJewelSockets.sort((a, b) => a - b),
    );
  }

  const topoRepeat = await client.call("get_tree_topology", {}, 20_000);
  assert.equal(readOptionalNumber(topoRepeat, "nodeCount"), nodeList.length);
}

describe("@pob4agents/lua-bridge Live LuaJIT Engine RPCs", () => {
  const liveEngineDir = resolveLiveEngineDir();
  const hasRealEngine = liveEngineDir.length > 0;

  it("verifies clear_derived_cache, direct_calc, get_tree_topology, and red_text_probe on real LuaJIT", {
    skip: !hasRealEngine,
  }, async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-live-rpcs-"));
    const client = new BridgeClient({
      engineDir: liveEngineDir,
      runtimeDir,
      slotName: "live-rpcs",
    });
    try {
      const started = await client.start();
      assert.equal(started.ok, true, started.ok ? undefined : started.error.message);

      const caps = client.getCaps();
      assert.equal(caps.cowSnapshot, true);
      assert.equal(caps.clearDerivedCache, true);
      assert.equal(caps.directCalc, true);
      assert.equal(caps.treeTopology, true);

      await client.call(
        "import_code",
        { code: xmlToShareCode(LIVE_POE2_RANGER_XML), mode: "replace" },
        30_000,
      );

      const worker = asSnapshotWorker(client);
      await verifyCowDerivedIsolation(client, worker);
      await verifyDirectCalcParity(client, worker);
      await verifyRuntimeTreeTopology(client, liveEngineDir);

      const liveProbe = await client.call("red_text_probe", {}, 20_000);
      assert.equal(ownValue(liveProbe, "canUseBonded"), false);

      const isolatedProbe = runRedTextProbeInRealLuajit(liveEngineDir, runtimeDir);
      const whenNil = isRecord(isolatedProbe.whenNil) ? isolatedProbe.whenNil : {};
      const whenTrue = isRecord(isolatedProbe.whenTrue) ? isolatedProbe.whenTrue : {};
      const whenFalse = isRecord(isolatedProbe.whenFalse) ? isolatedProbe.whenFalse : {};
      assert.equal(Object.hasOwn(whenNil, "canUseBonded"), false);
      assert.equal(ownValue(whenTrue, "canUseBonded"), true);
      assert.equal(ownValue(whenFalse, "canUseBonded"), false);
    } finally {
      await client.close();
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
