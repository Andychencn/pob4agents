// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { describe, it } from "node:test";
import { isRecord, xmlToShareCode } from "@pob4agents/core";
import {
  type BridgeChildProcess,
  type BridgeChildSpawner,
  BridgeClient,
  type BridgeClientFactory,
  isValidEngineDir,
} from "@pob4agents/lua-bridge";
import { startDaemonServer } from "@pob4agents/pob2-cli";
import { formatItemsMarkdown } from "../src/cli/commands/builds/inspect_format.js";
import { captureCli } from "./support/cli.js";

function makeStandardSlots(
  equippedIds: ReadonlyMap<string, number>,
  options: {
    readonly useSecondWeaponSet?: boolean;
    readonly showRing3?: boolean;
  } = {},
): Array<Record<string, unknown>> {
  const ws2 = options.useSecondWeaponSet === true;
  return [
    { name: "Weapon 1", selItemId: equippedIds.get("Weapon 1") ?? 0, shown: !ws2, inactive: false },
    {
      name: "Weapon 1 Swap",
      selItemId: equippedIds.get("Weapon 1 Swap") ?? 0,
      shown: ws2,
      inactive: false,
    },
    { name: "Weapon 2", selItemId: equippedIds.get("Weapon 2") ?? 0, shown: !ws2, inactive: false },
    {
      name: "Weapon 2 Swap",
      selItemId: equippedIds.get("Weapon 2 Swap") ?? 0,
      shown: ws2,
      inactive: false,
    },
    { name: "Helmet", selItemId: equippedIds.get("Helmet") ?? 0, shown: true, inactive: false },
    {
      name: "Body Armour",
      selItemId: equippedIds.get("Body Armour") ?? 0,
      shown: true,
      inactive: false,
    },
    { name: "Gloves", selItemId: equippedIds.get("Gloves") ?? 0, shown: true, inactive: false },
    { name: "Boots", selItemId: equippedIds.get("Boots") ?? 0, shown: true, inactive: false },
    { name: "Amulet", selItemId: equippedIds.get("Amulet") ?? 0, shown: true, inactive: false },
    { name: "Ring 1", selItemId: equippedIds.get("Ring 1") ?? 0, shown: true, inactive: false },
    { name: "Ring 2", selItemId: equippedIds.get("Ring 2") ?? 0, shown: true, inactive: false },
    {
      name: "Ring 3",
      selItemId: equippedIds.get("Ring 3") ?? 0,
      shown: options.showRing3 === true,
      inactive: false,
    },
    { name: "Belt", selItemId: equippedIds.get("Belt") ?? 0, shown: true, inactive: false },
    { name: "Charm 1", selItemId: equippedIds.get("Charm 1") ?? 0, shown: true, inactive: false },
    { name: "Charm 2", selItemId: equippedIds.get("Charm 2") ?? 0, shown: true, inactive: false },
    { name: "Charm 3", selItemId: equippedIds.get("Charm 3") ?? 0, shown: true, inactive: false },
    { name: "Flask 1", selItemId: equippedIds.get("Flask 1") ?? 0, shown: true, inactive: false },
    { name: "Flask 2", selItemId: equippedIds.get("Flask 2") ?? 0, shown: true, inactive: false },
    { name: "Arm 1", selItemId: 0, shown: true, inactive: false },
    { name: "Arm 2", selItemId: 0, shown: true, inactive: false },
    { name: "Leg 1", selItemId: 0, shown: true, inactive: false },
    { name: "Leg 2", selItemId: 0, shown: true, inactive: false },
    { name: "Jewel 2491", selItemId: 0, shown: true, inactive: false, nodeId: 2491 },
  ];
}

const SAMPLE_BUILD_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  "<PathOfBuilding2>",
  '  <Build level="92" className="Mercenary" ascendClassName="Witchhunter" mainSocketGroup="1" />',
  '  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="9" ascendClassId="1" nodes="1,2" /></Tree>',
  "  <Items />",
  "  <Skills />",
  "</PathOfBuilding2>",
].join("\n");

function makeFullNonWeaponGear(): {
  readonly equipped: Map<string, number>;
  readonly items: Array<Record<string, unknown>>;
} {
  const equipped = new Map<string, number>([
    ["Weapon 1", 1],
    ["Helmet", 2],
    ["Body Armour", 3],
    ["Gloves", 4],
    ["Boots", 5],
    ["Amulet", 6],
    ["Ring 1", 7],
    ["Ring 2", 8],
    ["Belt", 9],
    ["Charm 1", 10],
    ["Charm 2", 11],
    ["Charm 3", 12],
    ["Flask 1", 13],
    ["Flask 2", 14],
  ]);
  const items = [
    { id: 2, name: "Helm", type: "Helmet" },
    { id: 3, name: "Body", type: "Body Armour" },
    { id: 4, name: "Gloves", type: "Gloves" },
    { id: 5, name: "Boots", type: "Boots" },
    { id: 6, name: "Amulet", type: "Amulet" },
    { id: 7, name: "Ring A", type: "Ring" },
    { id: 8, name: "Ring B", type: "Ring" },
    { id: 9, name: "Belt", type: "Belt" },
    { id: 10, name: "Thawing Charm", type: "Charm" },
    { id: 11, name: "Grounding Charm", type: "Charm" },
    { id: 12, name: "Amethyst Charm", type: "Charm" },
    { id: 13, name: "Ultimate Life Flask", type: "Flask" },
    { id: 14, name: "Ultimate Mana Flask", type: "Flask" },
  ];
  return { equipped, items };
}

function createItemsMockSpawner(
  listItemsPayload: Readonly<Record<string, unknown>>,
): BridgeChildSpawner {
  return () => {
    const emitter = new EventEmitter();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let killed = false;
    let exitCode: number | null = null;
    const decoder = new StringDecoder("utf8");
    let buf = "";

    stdin.on("data", (chunk: Buffer | string) => {
      buf += typeof chunk === "string" ? chunk : decoder.write(chunk);
      let idx = buf.indexOf("\n");
      while (idx >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line.length > 0) {
          const parsed: unknown = JSON.parse(line);
          if (
            isRecord(parsed) &&
            typeof parsed.id === "number" &&
            typeof parsed.method === "string"
          ) {
            const result: Record<string, unknown> =
              parsed.method === "list_items"
                ? { ...listItemsPayload }
                : parsed.method === "get_build_info"
                  ? {
                      level: 92,
                      classId: 9,
                      className: "Mercenary",
                      ascendClassName: "Witchhunter",
                      treeVersion: "0_5",
                    }
                  : parsed.method === "save_xml"
                    ? { xml: SAMPLE_BUILD_XML }
                    : parsed.method === "get_stats"
                      ? { stats: { CombinedDPS: 100000, TotalEHP: 45000, Life: 2500, Spirit: 100 } }
                      : { ok: true };
            stdout.write(`${JSON.stringify({ id: parsed.id, ok: true, result })}\n`);
          }
        }
        idx = buf.indexOf("\n");
      }
    });

    queueMicrotask(() => {
      stdout.write(`${JSON.stringify({ event: "gate_result", data: { ok: true } })}\n`);
      stdout.write(
        `${JSON.stringify({ event: "hello", data: { pobVersion: "0.23.1", bridge: "2.0.0" } })}\n`,
      );
    });

    const child: BridgeChildProcess = Object.assign(emitter, {
      stdin,
      stdout,
      stderr,
      pid: 99996,
      get exitCode() {
        return exitCode;
      },
      get killed() {
        return killed;
      },
      kill: () => {
        if (!killed) {
          killed = true;
          exitCode = 0;
          emitter.emit("exit", 0, null);
        }
        return true;
      },
    });
    return child;
  };
}

describe("pob2 items default Markdown empty-slots summary", () => {
  it("reports empty charms/flasks and distinguishes Weapon 2 occupied by a 2H weapon", () => {
    const equipped = new Map<string, number>([
      ["Weapon 1", 1],
      ["Helmet", 2],
      ["Body Armour", 3],
      ["Gloves", 4],
      ["Boots", 5],
      ["Amulet", 6],
      ["Ring 1", 7],
      ["Ring 2", 8],
      ["Belt", 9],
    ]);
    const items = [
      { id: 1, name: "Spirit Core", baseName: "Desolate Crossbow", type: "Crossbow" },
      { id: 2, name: "Gale Mask", baseName: "Viper Cap", type: "Helmet" },
      { id: 3, name: "Viper Coat", baseName: "Sleek Jacket", type: "Body Armour" },
      { id: 4, name: "Storm Grip", baseName: "Gauze Wraps", type: "Gloves" },
      { id: 5, name: "Wind Stride", baseName: "Laced Boots", type: "Boots" },
      { id: 6, name: "Fate Chain", baseName: "Solar Amulet", type: "Amulet" },
      { id: 7, name: "Dusk Band", baseName: "Prismatic Ring", type: "Ring" },
      { id: 8, name: "Rift Loop", baseName: "Topaz Ring", type: "Ring" },
      { id: 9, name: "Grim Sash", baseName: "Heavy Belt", type: "Belt" },
    ];
    const md = formatItemsMarkdown({ slots: makeStandardSlots(equipped), items });
    const lastLine = md.split("\n").at(-1) ?? "";
    assert.equal(
      lastLine,
      "Empty slots: Charm 1, Charm 2, Charm 3, Flask 1, Flask 2 (Weapon 2 occupied by 2H)",
    );
    assert.ok(Buffer.byteLength(lastLine, "utf8") <= 120);
    assert.equal(lastLine.includes("Arm 1"), false);
    assert.equal(lastLine.includes("Ring 3"), false);
    assert.equal(lastLine.includes("Jewel"), false);
  });

  it("treats empty Weapon 2 as a genuine empty slot for 1H weapons and Bows (Quiver slot)", () => {
    const { equipped, items: baseItems } = makeFullNonWeaponGear();

    const wandMd = formatItemsMarkdown({
      slots: makeStandardSlots(equipped),
      items: [
        { id: 1, name: "Tempest Spire", baseName: "Siphoning Wand", type: "Wand" },
        ...baseItems,
      ],
    });
    assert.equal(wandMd.split("\n").at(-1), "Empty slots: Weapon 2");

    const bowMd = formatItemsMarkdown({
      slots: makeStandardSlots(equipped),
      items: [{ id: 1, name: "Doom Bow", baseName: "Warmonger Bow", type: "Bow" }, ...baseItems],
    });
    assert.equal(bowMd.split("\n").at(-1), "Empty slots: Weapon 2");
  });

  it("recognizes PoE2 Staff (Quarterstaff) and Two Hand Axe/Mace/Sword, respects Giant's Blood equipped offhand, and handles Ring 3", () => {
    const { equipped, items: baseItems } = makeFullNonWeaponGear();

    // PoE2 Data/Bases/staff.lua gives Quarterstaff bases `type = "Staff"` (subType = "Warstaff").
    for (const weapon of [
      { id: 1, name: "Pillar of the Caged God", baseName: "Long Quarterstaff", type: "Staff" },
      { id: 1, name: "Titan Cleaver", baseName: "Sundering Axe", type: "Two Hand Axe" },
      { id: 1, name: "Earthshaker", baseName: "Cultist Greathammer", type: "Two Hand Mace" },
      { id: 1, name: "Duskblade", baseName: "Broad Greatsword", type: "Two Hand Sword" },
    ]) {
      const md = formatItemsMarkdown({
        slots: makeStandardSlots(equipped),
        items: [weapon, ...baseItems],
      });
      assert.equal(
        md.split("\n").at(-1),
        "Empty slots: none (Weapon 2 occupied by 2H)",
        `expected 2H occupancy for type=${weapon.type}`,
      );
    }

    // Giant's Blood: Two Hand Mace in Weapon 1 + Shield equipped in Weapon 2 -> zero noise.
    const giantsBloodEquipped = new Map(equipped);
    giantsBloodEquipped.set("Weapon 2", 15);
    const giantsBloodMd = formatItemsMarkdown({
      slots: makeStandardSlots(giantsBloodEquipped),
      items: [
        { id: 1, name: "Earthshaker", baseName: "Cultist Greathammer", type: "Two Hand Mace" },
        { id: 15, name: "Iron Bulwark", baseName: "Tower Shield", type: "Shield" },
        ...baseItems,
      ],
    });
    assert.equal(giantsBloodMd.includes("Empty slots:"), false);

    // AdditionalRingSlot active (`Ring 3` shown: true and empty) -> reported as empty.
    const ring3Md = formatItemsMarkdown({
      slots: makeStandardSlots(giantsBloodEquipped, { showRing3: true }),
      items: [
        { id: 1, name: "Earthshaker", baseName: "Cultist Greathammer", type: "Two Hand Mace" },
        { id: 15, name: "Iron Bulwark", baseName: "Tower Shield", type: "Shield" },
        ...baseItems,
      ],
    });
    assert.equal(ring3Md.split("\n").at(-1), "Empty slots: Ring 3");
  });

  it("handles active weapon swap 2H offhand occupancy, full 1H builds, single-slot filter, and 120B cap", () => {
    const { equipped: full2hSwap, items: baseItems } = makeFullNonWeaponGear();
    const full1hEquipped = new Map(full2hSwap);
    full1hEquipped.set("Weapon 2", 15);
    const full1hMd = formatItemsMarkdown({
      slots: makeStandardSlots(full1hEquipped),
      items: [
        { id: 1, name: "Oak Wand", type: "Wand" },
        { id: 15, name: "Aegis Focus", type: "Focus" },
        ...baseItems,
      ],
    });
    assert.equal(full1hMd.includes("Empty slots:"), false);

    // Active Weapon Swap 2 with Quarterstaff (`type: "Staff"` in PoE2 engine).
    full2hSwap.delete("Weapon 1");
    full2hSwap.set("Weapon 1 Swap", 1);
    const full2hMd = formatItemsMarkdown({
      slots: makeStandardSlots(full2hSwap, { useSecondWeaponSet: true }),
      items: [
        { id: 1, name: "Pillar of the Caged God", baseName: "Long Quarterstaff", type: "Staff" },
        ...baseItems,
      ],
    });
    assert.equal(full2hMd.split("\n").at(-1), "Empty slots: none (Weapon 2 Swap occupied by 2H)");

    // Single-slot filter must not emit a build-wide empty slots summary.
    const filteredMd = formatItemsMarkdown(
      { slots: [{ name: "Helmet", selItemId: 2, shown: true }], items: [{ id: 2, name: "Helm" }] },
      "Helmet",
    );
    assert.equal(filteredMd.includes("Empty slots:"), false);

    // Many empty slots compact cleanly within 120 bytes.
    const nakedMd = formatItemsMarkdown({ slots: makeStandardSlots(new Map()), items: [] });
    const lastLine = nakedMd.split("\n").at(-1) ?? "";
    assert.ok(lastLine.startsWith("Empty slots: "));
    assert.ok(Buffer.byteLength(lastLine, "utf8") <= 120, `Exceeded 120B: ${lastLine}`);
    assert.ok(lastLine.includes("more"));
  });

  it("prefers engine slots[].valid over 2H type fallback so Giant's Blood / Instruments of Power / Lord of the Wilds empty offhands are not misreported", () => {
    const { equipped, items: baseItems } = makeFullNonWeaponGear();
    const withWeapon2Valid = (valid: readonly number[]): Array<Record<string, unknown>> =>
      makeStandardSlots(equipped).map((sl) => (sl.name === "Weapon 2" ? { ...sl, valid } : sl));

    for (const weapon of [
      { id: 1, name: "Earthshaker", baseName: "Cultist Greathammer", type: "Two Hand Mace" },
      { id: 1, name: "Pillar of the Caged God", baseName: "Long Quarterstaff", type: "Staff" },
      { id: 1, name: "Primal Fang", baseName: "Changeling Talisman", type: "Talisman" },
    ]) {
      const allowedMd = formatItemsMarkdown({
        slots: withWeapon2Valid([1, 20]),
        items: [weapon, ...baseItems],
      });
      assert.equal(
        allowedMd.split("\n").at(-1),
        "Empty slots: Weapon 2",
        `expected empty Weapon 2 when engine valid[] is non-empty for ${weapon.type}`,
      );

      const blockedMd = formatItemsMarkdown({
        slots: withWeapon2Valid([]),
        items: [weapon, ...baseItems],
      });
      assert.equal(
        blockedMd.split("\n").at(-1),
        "Empty slots: none (Weapon 2 occupied by 2H)",
        `expected 2H occupancy when engine valid[] is empty for ${weapon.type}`,
      );
    }
  });

  it("renders empty-slots summary end-to-end via captureCli(['items']) while keeping --json unchanged", async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-items-e2e-"));
    const equipped = new Map<string, number>([
      ["Weapon 1", 1],
      ["Helmet", 2],
      ["Body Armour", 3],
      ["Gloves", 4],
      ["Boots", 5],
      ["Amulet", 6],
      ["Ring 1", 7],
      ["Ring 2", 8],
      ["Belt", 9],
    ]);
    const listItemsPayload = {
      activeItemSetId: "1",
      slots: makeStandardSlots(equipped),
      items: [
        { id: 1, name: "Spirit Core", baseName: "Desolate Crossbow", type: "Crossbow" },
        { id: 2, name: "Gale Mask", baseName: "Viper Cap", type: "Helmet" },
        { id: 3, name: "Viper Coat", baseName: "Sleek Jacket", type: "Body Armour" },
        { id: 4, name: "Storm Grip", baseName: "Gauze Wraps", type: "Gloves" },
        { id: 5, name: "Wind Stride", baseName: "Laced Boots", type: "Boots" },
        { id: 6, name: "Fate Chain", baseName: "Solar Amulet", type: "Amulet" },
        { id: 7, name: "Dusk Band", baseName: "Prismatic Ring", type: "Ring" },
        { id: 8, name: "Rift Loop", baseName: "Topaz Ring", type: "Ring" },
        { id: 9, name: "Grim Sash", baseName: "Heavy Belt", type: "Belt" },
      ],
    };
    const spawner = createItemsMockSpawner(listItemsPayload);
    const bridgeClientFactory: BridgeClientFactory = (slotName) =>
      new BridgeClient({
        slotName,
        engineDir: runtimeDir,
        runtimeDir,
        spawnChild: spawner,
        launchSpecOverride: {
          exe: "mock",
          args: [],
          cwd: runtimeDir,
          env: {},
          gameDir: runtimeDir,
          dataRoot: runtimeDir,
          bridgeLua: path.join(runtimeDir, "bridge.lua"),
          runnerLua: path.join(runtimeDir, "runner.lua"),
          backend: "custom-cmd",
        },
        skipVersionProbe: true,
      });
    const server = await startDaemonServer({
      runtimeDir,
      engineDir: runtimeDir,
      bridgeClientFactory,
      disableGlobalIdle: true,
      offline: true,
      announceStderr: () => {},
    });
    try {
      const env = { POB2_RUNTIME_DIR: runtimeDir, POB2_NO_CHANGELOG_NOTICE: "1" };
      const loadRes = await captureCli(["load", xmlToShareCode(SAMPLE_BUILD_XML)], {
        runtimeDir,
        env,
      });
      assert.equal(loadRes.code, 0, loadRes.stdout + loadRes.stderr);

      const mdRes = await captureCli(["items"], { runtimeDir, env });
      assert.equal(mdRes.code, 0, mdRes.stdout + mdRes.stderr);
      assert.ok(mdRes.stdout.includes("- [Weapon 1] #1 Spirit Core"));
      assert.equal(
        mdRes.stdout.trimEnd().split("\n").at(-1),
        "Empty slots: Charm 1, Charm 2, Charm 3, Flask 1, Flask 2 (Weapon 2 occupied by 2H)",
      );

      const jsonRes = await captureCli(["items", "--json"], { runtimeDir, env });
      assert.equal(jsonRes.code, 0, jsonRes.stdout + jsonRes.stderr);
      const parsed: unknown = JSON.parse(jsonRes.stdout);
      assert.ok(isRecord(parsed));
      assert.equal(parsed.ok, true);
      assert.equal(parsed.game, "poe2");
      assert.ok(Array.isArray(parsed.slots) && Array.isArray(parsed.items));
      assert.equal(Object.hasOwn(parsed, "emptySlots"), false);
    } finally {
      await server.stop();
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });

  it("preserves offhand valid boolean through default slim captureCli(['items']) so Giant's Blood empty Weapon 2 is not misreported as occupied by 2H", async () => {
    const { equipped, items: baseItems } = makeFullNonWeaponGear();
    const runDefaultItemsCase = async (
      weapon: Record<string, unknown>,
      weapon2Valid: boolean | readonly number[],
    ) => {
      const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-items-slim-valid-"));
      const slots = makeStandardSlots(equipped).map((sl) =>
        sl.name === "Weapon 2"
          ? { ...sl, valid: weapon2Valid }
          : sl.name === "Weapon 1"
            ? { ...sl, valid: [1] }
            : sl,
      );
      const spawner = createItemsMockSpawner({
        activeItemSetId: "1",
        slots,
        items: [weapon, ...baseItems],
      });
      const bridgeClientFactory: BridgeClientFactory = (slotName) =>
        new BridgeClient({
          slotName,
          engineDir: runtimeDir,
          runtimeDir,
          spawnChild: spawner,
          launchSpecOverride: {
            exe: "mock",
            args: [],
            cwd: runtimeDir,
            env: {},
            gameDir: runtimeDir,
            dataRoot: runtimeDir,
            bridgeLua: path.join(runtimeDir, "bridge.lua"),
            runnerLua: path.join(runtimeDir, "runner.lua"),
            backend: "custom-cmd",
          },
          skipVersionProbe: true,
        });
      const server = await startDaemonServer({
        runtimeDir,
        engineDir: runtimeDir,
        bridgeClientFactory,
        disableGlobalIdle: true,
        offline: true,
        announceStderr: () => {},
      });
      try {
        const env = {
          POB2_RUNTIME_DIR: runtimeDir,
          POB2_NO_CHANGELOG_NOTICE: "1",
          POB2_NO_PREWARM: "1",
        };
        const loadRes = await captureCli(["load", xmlToShareCode(SAMPLE_BUILD_XML)], {
          runtimeDir,
          env,
        });
        assert.equal(loadRes.code, 0, loadRes.stdout + loadRes.stderr);

        const mdRes = await captureCli(["items"], { runtimeDir, env });
        assert.equal(mdRes.code, 0, mdRes.stdout + mdRes.stderr);
        const jsonRes = await captureCli(["items", "--json"], { runtimeDir, env });
        assert.equal(jsonRes.code, 0, jsonRes.stdout + jsonRes.stderr);
        return {
          mdLastLine: mdRes.stdout.trimEnd().split("\n").at(-1) ?? "",
          json: jsonRes.stdout,
        };
      } finally {
        await server.stop();
        fs.rmSync(runtimeDir, { recursive: true, force: true });
      }
    };

    // Giant's Blood with empty Weapon 2: engine valid=[1, 15] (or valid=true) survives slim as boolean true.
    const gbArray = await runDefaultItemsCase(
      { id: 1, name: "Earthshaker", baseName: "Cultist Greathammer", type: "Two Hand Mace" },
      [1, 15],
    );
    assert.equal(gbArray.mdLastLine, "Empty slots: Weapon 2");
    const gbParsed: unknown = JSON.parse(gbArray.json);
    assert.ok(isRecord(gbParsed) && Array.isArray(gbParsed.slots));
    const gbW1 = gbParsed.slots.find((s) => isRecord(s) && s.name === "Weapon 1");
    const gbW2 = gbParsed.slots.find((s) => isRecord(s) && s.name === "Weapon 2");
    assert.ok(isRecord(gbW1) && Object.hasOwn(gbW1, "valid") === false);
    assert.ok(isRecord(gbW2) && gbW2.valid === true);

    const gbBool = await runDefaultItemsCase(
      { id: 1, name: "Earthshaker", baseName: "Cultist Greathammer", type: "Two Hand Mace" },
      true,
    );
    assert.equal(gbBool.mdLastLine, "Empty slots: Weapon 2");

    // Standard 2H weapon with valid=false (or valid=[]): still reports Weapon 2 occupied by 2H.
    const std2h = await runDefaultItemsCase(
      { id: 1, name: "Spirit Core", baseName: "Desolate Crossbow", type: "Crossbow" },
      false,
    );
    assert.equal(std2h.mdLastLine, "Empty slots: none (Weapon 2 occupied by 2H)");
  });

  const liveEngineDir = [process.env.POB2_ENGINE_DIR, process.env.POB2_ROOT]
    .map((v) => v?.trim() ?? "")
    .find((v) => v.length > 0 && isValidEngineDir(v));

  it("verifies empty-slots summary and 2H offhand occupancy on a legal build against the real PoB2 engine", {
    skip: liveEngineDir === undefined,
  }, async () => {
    const engineDir = liveEngineDir ?? "";
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-items-live-"));
    const legalCrossbowXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      "<PathOfBuilding2>",
      '  <Build level="90" targetVersion="0_1" className="Mercenary" ascendClassName="Witchhunter" mainSocketGroup="1" />',
      '  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="9" ascendClassId="1" nodes="" /></Tree>',
      '  <Skills activeSkillSet="1"><SkillSet id="1" /></Skills>',
      '  <Items activeItemSet="1">',
      '    <Item id="1">Rarity: RARE\nIron Volley\nMakeshift Crossbow\nImplicits: 0\n+20 to Accuracy Rating</Item>',
      '    <Item id="2">Rarity: RARE\nGale Mask\nRusted Greathelm\nImplicits: 0\n+40 to maximum Life</Item>',
      '    <Item id="3">Rarity: RARE\nIron Coat\nRusted Cuirass\nImplicits: 0\n+60 to maximum Life</Item>',
      '    <Item id="4">Rarity: RARE\nStone Grip\nStocky Mitts\nImplicits: 0\n+30 to maximum Life</Item>',
      '    <Item id="5">Rarity: RARE\nSteel Stride\nRough Greaves\nImplicits: 0\n+25 to maximum Life</Item>',
      '    <Item id="6">Rarity: RARE\nFate Chain\nCrimson Amulet\nImplicits: 0\n+20 to maximum Life</Item>',
      '    <Item id="7">Rarity: RARE\nDusk Band\nIron Ring\nImplicits: 0\n+20 to maximum Life</Item>',
      '    <Item id="8">Rarity: RARE\nFlame Loop\nRuby Ring\nImplicits: 0\n+20 to maximum Life</Item>',
      '    <Item id="9">Rarity: RARE\nStout Sash\nRawhide Belt\nImplicits: 0\n+25 to maximum Life</Item>',
      '    <ItemSet id="1">',
      '      <Slot name="Weapon 1" itemId="1" />',
      '      <Slot name="Helmet" itemId="2" />',
      '      <Slot name="Body Armour" itemId="3" />',
      '      <Slot name="Gloves" itemId="4" />',
      '      <Slot name="Boots" itemId="5" />',
      '      <Slot name="Amulet" itemId="6" />',
      '      <Slot name="Ring 1" itemId="7" />',
      '      <Slot name="Ring 2" itemId="8" />',
      '      <Slot name="Belt" itemId="9" />',
      "    </ItemSet>",
      "  </Items>",
      '  <Config activeConfigSet="1"><ConfigSet id="1" title="Default" /></Config>',
      "</PathOfBuilding2>",
    ].join("\n");

    const server = await startDaemonServer({
      runtimeDir,
      engineDir,
      disableGlobalIdle: true,
      offline: true,
      announceStderr: () => {},
    });
    try {
      const env = {
        POB2_RUNTIME_DIR: runtimeDir,
        POB2_ENGINE_DIR: engineDir,
        POB2_NO_CHANGELOG_NOTICE: "1",
        POB2_NO_PREWARM: "1",
      };
      const loadRes = await captureCli(["load", xmlToShareCode(legalCrossbowXml), "--json"], {
        runtimeDir,
        env,
      });
      assert.equal(loadRes.code, 0, loadRes.stdout + loadRes.stderr);

      const mdRes = await captureCli(["items"], { runtimeDir, env });
      assert.equal(mdRes.code, 0, mdRes.stdout + mdRes.stderr);
      assert.ok(mdRes.stdout.includes("- [Weapon 1] #1"));
      const lastLine = mdRes.stdout.trimEnd().split("\n").at(-1) ?? "";
      assert.ok(lastLine.startsWith("Empty slots: "), `unexpected last line: ${lastLine}`);
      assert.ok(lastLine.includes("Flask 1") && lastLine.includes("Flask 2"), lastLine);
      assert.ok(lastLine.includes("(Weapon 2 occupied by 2H)"), lastLine);
      assert.equal(lastLine.includes("Arm 1"), false, lastLine);
      assert.equal(lastLine.includes("Ring 3"), false, lastLine);
      assert.ok(Buffer.byteLength(lastLine, "utf8") <= 120, `Exceeded 120B: ${lastLine}`);

      const fullJsonRes = await captureCli(["items", "--full", "--json"], { runtimeDir, env });
      assert.equal(fullJsonRes.code, 0, fullJsonRes.stdout + fullJsonRes.stderr);
      const parsed: unknown = JSON.parse(fullJsonRes.stdout);
      assert.ok(isRecord(parsed) && Array.isArray(parsed.slots));
      const weapon2 = parsed.slots.find((s) => isRecord(s) && s.name === "Weapon 2");
      assert.ok(isRecord(weapon2) && Array.isArray(weapon2.valid));
      assert.equal(weapon2.valid.length, 0);
    } finally {
      await server.stop();
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
