// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  auditCampaignQuestRewards,
  createTransportWorkerAdapter,
  diagnoseBuild,
  evaluateManaSustainabilityCurve,
  evaluateRunesLive,
  inspectBuildConfig,
  triageRedTextProbe,
} from "@pob4agents/analyzer";
import { type BridgeTransport, ok } from "@pob4agents/core";
import { loadQuestKeysFromLua } from "@pob4agents/lua-bridge";
import { parseRuneInstillCatalog } from "@pob4agents/solvers";
import { createStatefulMockBridge } from "./mock_bridge.js";

const SAMPLE_CONFIG_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  "<PathOfBuilding2>",
  '  <Build level="94" className="Mercenary" ascendClassName="Gemling Legionnaire" mainSocketGroup="12" />',
  '  <Config activeConfigSet="1">',
  '    <ConfigSet id="1" title="Default">',
  '      <Input name="multiplierRage" number="66"/>',
  '      <Input name="conditionReloadedRecently" boolean="true"/>',
  '      <Input name="questAct 4Eye of HinekoraSilent Hall" boolean="false"/>',
  '      <Input name="enemyIsBoss" string="Pinnacle"/>',
  "    </ConfigSet>",
  '    <ConfigSet id="2" title="Inactive">',
  '      <Input name="inactiveOnlyFlag" boolean="true"/>',
  "    </ConfigSet>",
  "  </Config>",
  "</PathOfBuilding2>",
].join("\n");

const SAMPLE_QUEST_REWARDS_LUA = `return {
  { Description = "Act 1", Area = "Clearfell", Info = "Beira", Type = "check", useConfig = true, defaultState = true, Stat = "+10% to Cold Resistance" },
  { Description = "Act 1", Area = "Freythorn", Info = "The King in the Mists", Type = "check", useConfig = true, defaultState = true, Stat = "+30 to Spirit" },
  { Description = "Act 4", Area = "Eye of Hinekora", Info = "Silent Hall", Type = "check", useConfig = true, defaultState = true, Stat = "+5% to Maximum Mana" },
  { Description = "Interlude 2", Area = "Qimah", Info = "Seven Pillars", Type = "list", useConfig = true, Options = { "None", "Elemental" }, Stat = "+5% to all Elemental Resistances" },
}`;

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

function makeOverrideTransport(
  overrides: Readonly<Record<string, Record<string, unknown>>>,
  base?: BridgeTransport,
): BridgeTransport {
  const fallback = base ?? createStatefulMockBridge().transport;
  return {
    async start() {
      return fallback.start();
    },
    async request(req) {
      const hit = Object.hasOwn(overrides, req.method) ? overrides[req.method] : undefined;
      if (hit !== undefined) {
        return ok({ id: req.id, ok: true, result: hit, durationMs: 1 });
      }
      return fallback.request(req);
    },
    async health() {
      return fallback.health();
    },
    async close() {
      await fallback.close();
    },
  };
}

describe("Config XML inputs, quest rewards alignment, mainSocketGroup mana, bound runes & red-text", () => {
  it("extracts active ConfigSet XML inputs into inspectBuildConfig.inputs without leaking inactive sets", async () => {
    const transport = makeOverrideTransport({
      save_xml: { xml: SAMPLE_CONFIG_XML },
      list_config: {
        sections: [
          {
            title: "Quest Rewards",
            items: [
              { var: "questAct 1ClearfellBeira", label: "Beira", value: true, type: "check" },
              {
                var: "questAct 4Eye of HinekoraSilent Hall",
                label: "Silent Hall",
                value: false,
                type: "check",
              },
            ],
          },
        ],
      },
    });
    const cfg = await inspectBuildConfig(transport);

    assert.equal(cfg.inputs.multiplierRage, 66);
    assert.equal(cfg.inputs.conditionReloadedRecently, true);
    assert.equal(cfg.inputs["questAct 4Eye of HinekoraSilent Hall"], false);
    assert.equal(cfg.inputs.enemyIsBoss, "Pinnacle");
    assert.equal(Object.hasOwn(cfg.inputs, "inactiveOnlyFlag"), false);
    assert.equal(cfg.vars["questAct 1ClearfellBeira"], true);
  });

  it("aligns loadQuestKeysFromLua and auditCampaignQuestRewards with PoB2 sections values", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-quest-lua-"));
    try {
      const dataDir = path.join(tmpDir, "Data");
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(tmpDir, "Launch.lua"), "", "utf8");
      fs.writeFileSync(path.join(tmpDir, "GameVersions.lua"), "", "utf8");
      fs.writeFileSync(path.join(dataDir, "QuestRewards.lua"), SAMPLE_QUEST_REWARDS_LUA, "utf8");
      const parsed = loadQuestKeysFromLua(tmpDir);
      assert.ok(parsed !== null);
      assert.ok(parsed.booleanKeys.includes("questAct 1ClearfellBeira"));
      assert.ok(parsed.booleanKeys.includes("questAct 1FreythornThe King in the Mists"));
      assert.ok(parsed.booleanKeys.includes("questAct 4Eye of HinekoraSilent Hall"));
      assert.ok(parsed.optionKeys.includes("questInterlude 2QimahSeven Pillars"));

      const audit = auditCampaignQuestRewards(
        {
          sections: [
            {
              title: "Quest Rewards",
              items: [
                { var: "questAct 1ClearfellBeira", value: true },
                { var: "questAct 1FreythornThe King in the Mists", value: true },
                { var: "questAct 4Eye of HinekoraSilent Hall", value: false },
                { var: "questInterlude 2QimahSeven Pillars", value: "Elemental" },
              ],
            },
          ],
        },
        {
          questKeysOverride: parsed,
          questMetadata: [
            {
              key: "questAct 1ClearfellBeira",
              act: "Act 1",
              area: "Clearfell",
              info: "Beira",
              stat: "+10% to Cold Resistance",
            },
            {
              key: "questAct 1FreythornThe King in the Mists",
              act: "Act 1",
              area: "Freythorn",
              info: "The King in the Mists",
              stat: "+30 to Spirit",
            },
            {
              key: "questAct 4Eye of HinekoraSilent Hall",
              act: "Act 4",
              area: "Eye of Hinekora",
              info: "Silent Hall",
              stat: "+5% to Maximum Mana",
            },
            {
              key: "questInterlude 2QimahSeven Pillars",
              act: "Interlude 2",
              area: "Qimah",
              info: "Seven Pillars",
              hasOptions: true,
              stat: "+5% to all Elemental Resistances",
            },
          ],
        },
      );

      assert.equal(audit.missedRewards.length, 1);
      assert.equal(audit.missedRewards[0]?.key, "questAct 4Eye of HinekoraSilent Hall");
      assert.equal(audit.missingSpiritTotal, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("targets active mainSocketGroup (e.g. #12 Glacial Bolt L19) in evaluateManaSustainabilityCurve", async () => {
    const mock = createStatefulMockBridge();
    const worker = createTransportWorkerAdapter(mock.transport);
    const groups = Array.from({ length: 12 }, (_, idx) => {
      if (idx === 0) {
        return {
          index: 1,
          enabled: true,
          label: "",
          gems: [{ name: "Crossbow Shot", level: 20, enabled: true, isSupport: false }],
        };
      }
      if (idx === 11) {
        return {
          index: 12,
          enabled: true,
          label: "",
          gems: [
            { name: "Verglas", level: 20, enabled: true, isSupport: true },
            { name: "Glacial Bolt", level: 19, enabled: true, isSupport: false },
          ],
        };
      }
      return { index: idx + 1, enabled: false, label: "", gems: [] };
    });

    const res = await evaluateManaSustainabilityCurve(
      worker,
      { Mana: 925, ManaCost: 133, Speed: 1.33, ManaRegenRecovery: 30 },
      groups,
      { mainSocketGroup: 12, liveProbe: false },
    );
    assert.equal(res.skillName, "Glacial Bolt");
    assert.equal(res.baseLevel, 19);
  });

  it("skips all-locked isSocketBound sockets in evaluateRunesLive and returns 0 replaceable sockets", async () => {
    const mock = createStatefulMockBridge();
    const catalog = makeBoundCatalog();
    const glovesRaw = [
      "Rarity: RARE",
      "Empyrean Touch",
      "War Wraps",
      "Sockets: S S",
      "Rune: Kolr's Hunt",
      "Rune: Serle's Triumph",
      "Implicits: 0",
      "+50 to maximum Life",
    ].join("\n");

    const rep = await evaluateRunesLive(mock.transport, {
      slot: "Gloves",
      catalog,
      rawItemText: glovesRaw,
      itemType: "Gloves",
      baseName: "War Wraps",
    });

    assert.equal(rep.evaluatedCount, 0);
    assert.equal(rep.replaceableSocketCount, 0);
    assert.deepEqual(rep.lockedSockets, ["Kolr's Hunt", "Serle's Triumph"]);
    assert.equal(rep.topCandidates.length, 0);
    assert.ok(rep.warnings.some((w) => w.includes("[socket-bound-locked]")));
  });

  it("demotes pure QoL ascendancy red-text lines out of coreSuspects while preserving core mechanics and 0.5.5 unsimulated skills", () => {
    const audit = triageRedTextProbe(
      {
        activeWeaponSet: 1,
        canUseBonded: false,
        passives: [
          {
            nodeId: 101,
            dn: "Storm's Recollection",
            ascendancyName: "Stormweaver",
            nodeType: "Notable",
            line: "Remnants can be collected from 50% further away",
          },
          {
            nodeId: 102,
            dn: "Azmeri Brew",
            ascendancyName: "Amazon",
            nodeType: "Notable",
            line: "Life Flasks also recover Mana",
          },
          {
            nodeId: 103,
            dn: "Tempest Caller",
            ascendancyName: "Stormweaver",
            nodeType: "Notable",
            line: "Trigger Elemental Storm on Critical Hit",
          },
          {
            nodeId: 104,
            dn: "Resonance",
            ascendancyName: "",
            nodeType: "Keystone",
            line: "Gain Endurance Charges instead of Frenzy Charges",
          },
        ],
      },
      {
        skillGroups: [
          {
            index: 12,
            enabled: true,
            gems: [
              { name: "Glacial Bolt", enabled: true, isSupport: false },
              { name: "Verglas", enabled: true, isSupport: true },
            ],
          },
          {
            index: 13,
            enabled: true,
            gems: [{ name: "Verisium Manifestations", enabled: true, isSupport: false }],
          },
        ],
      },
    );

    const coreNames = audit.coreSuspects.map((e) => e.sourceName);
    assert.ok(coreNames.some((n) => n.includes("Tempest Caller")));
    assert.ok(coreNames.some((n) => n.includes("Resonance")));
    assert.equal(
      coreNames.some((n) => n.includes("Storm's Recollection")),
      false,
    );
    assert.equal(
      coreNames.some((n) => n.includes("Azmeri Brew")),
      false,
    );

    const impactfulNames = audit.impactful.map((e) => e.sourceName);
    assert.ok(impactfulNames.some((n) => n.includes("Storm's Recollection")));
    assert.ok(impactfulNames.some((n) => n.includes("Azmeri Brew")));
    assert.ok(impactfulNames.includes("Verglas"));
    assert.ok(impactfulNames.includes("Verisium Manifestations"));
    assert.ok(impactfulNames.includes("Glacial Bolt"));
  });

  it("clarifies dehydration/reload/bonded copy and annotates WS2-satisfied attribute warnings in diagnoseBuild", async () => {
    const base = createStatefulMockBridge({
      stats: {
        CombinedDPS: 53829,
        TotalEHP: 27491,
        Life: 2668,
        Spirit: 122,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 75,
        Mana: 925,
        ManaCost: 133,
        Speed: 1.33,
        ManaRegenRecovery: 30,
      },
    });
    const transport = makeOverrideTransport(
      {
        get_stats: {
          stats: {
            CombinedDPS: 53829,
            TotalEHP: 27491,
            Life: 2668,
            Spirit: 122,
            FireResist: 75,
            ColdResist: 75,
            LightningResist: 75,
            ChaosResist: 75,
            Mana: 925,
            ManaCost: 133,
            Speed: 1.33,
            ManaRegenRecovery: 30,
          },
          warnings: ["You do not meet the Intelligence requirement of Frost Wall"],
        },
        get_sidebar: {
          warnings: ["You do not meet the Intelligence requirement of Frost Wall"],
        },
        deep_audit_probe: {
          pob2Version: "0.23.1",
          treeVersion: "0_5",
          resists: { Fire: { final: 75, cap: 75, total: 106 } },
          crossbow: {
            reloadTime: 0.73,
            effectiveReloadTime: 0.73,
            firingRate: 1.76,
            effectiveCycleRate: 1.33,
            reloadDpsLossPct: 24.3,
          },
          bondedRunes: {
            affectedItemCount: 2,
            canUseBonded: false,
            ascendClassName: "Gemling Legionnaire",
            affectedItems: [{ slot: "Gloves" }, { slot: "Boots" }],
          },
          weaponSetSwapAudit: {
            ws2Populated: true,
            ws1: { hasAttrDeficit: true },
            ws2: { hasAttrDeficit: false },
          },
        },
        eval_honest_dehydration: {
          dpsInflationRatio: 1.71,
          ehpInflationRatio: 1.02,
          scenarios: {
            Raw: { dps: 91843, totalEhp: 28000 },
            PinnacleSustained: { dps: 53829, totalEhp: 27491 },
          },
        },
      },
      base.transport,
    );

    const diag = await diagnoseBuild(transport);
    const panel = diag.findings.find((f) => f.category === "panel_inflation");
    const reload = diag.findings.find((f) => f.category === "crossbow_reload_cycle");
    const bonded = diag.findings.find((f) => f.category === "inactive_bonded_runes");

    assert.ok(panel?.message.includes("91843 -> PinnacleSustained 53829"));
    assert.ok(panel?.message.includes("ALREADY PinnacleSustained"));
    assert.ok(reload?.message.includes("firingRate=1.76/s -> effectiveCycleRate=1.33/s"));
    assert.ok(reload?.message.includes("already includes reload cycle"));
    assert.ok(bonded?.message.includes("primary modifiers still apply"));
    assert.ok(diag.summary.warnings[0]?.includes("副手 WS2 达标"));
  });
});
