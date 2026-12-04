// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatItemsMarkdown } from "../src/cli/commands/builds/inspect_format.js";

function makeStandardSlots(
  equippedIds: ReadonlyMap<string, number>,
  options: {
    readonly useSecondWeaponSet?: boolean;
    readonly showRing3?: boolean;
  } = {},
): Array<Record<string, unknown>> {
  const ws2 = options.useSecondWeaponSet === true;
  const rows: Array<Record<string, unknown>> = [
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
  return rows;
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
    const lines = md.split("\n");
    const lastLine = lines[lines.length - 1] ?? "";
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
    const baseItems = [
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

  it("handles active weapon swap 2H offhand occupancy and fully equipped builds with zero noise", () => {
    const full1hEquipped = new Map<string, number>([
      ["Weapon 1", 1],
      ["Weapon 2", 2],
      ["Helmet", 3],
      ["Body Armour", 4],
      ["Gloves", 5],
      ["Boots", 6],
      ["Amulet", 7],
      ["Ring 1", 8],
      ["Ring 2", 9],
      ["Belt", 10],
      ["Charm 1", 11],
      ["Charm 2", 12],
      ["Charm 3", 13],
      ["Flask 1", 14],
      ["Flask 2", 15],
    ]);
    const fullItems = [
      { id: 1, name: "Oak Wand", type: "Wand" },
      { id: 2, name: "Aegis Focus", type: "Focus" },
      { id: 3, name: "Helm", type: "Helmet" },
      { id: 4, name: "Body", type: "Body Armour" },
      { id: 5, name: "Gloves", type: "Gloves" },
      { id: 6, name: "Boots", type: "Boots" },
      { id: 7, name: "Amulet", type: "Amulet" },
      { id: 8, name: "Ring A", type: "Ring" },
      { id: 9, name: "Ring B", type: "Ring" },
      { id: 10, name: "Belt", type: "Belt" },
      { id: 11, name: "Charm A", type: "Charm" },
      { id: 12, name: "Charm B", type: "Charm" },
      { id: 13, name: "Charm C", type: "Charm" },
      { id: 14, name: "Life Flask", type: "Flask" },
      { id: 15, name: "Mana Flask", type: "Flask" },
    ];
    const full1hMd = formatItemsMarkdown({
      slots: makeStandardSlots(full1hEquipped),
      items: fullItems,
    });
    assert.equal(full1hMd.includes("Empty slots:"), false);

    // Full 2H build (Warstaff in Weapon 1 Swap active): no genuine empty slots, notes 2H offhand.
    const full2hSwap = new Map<string, number>(full1hEquipped);
    full2hSwap.delete("Weapon 1");
    full2hSwap.delete("Weapon 2");
    full2hSwap.set("Weapon 1 Swap", 1);
    const full2hItems = [
      { id: 1, name: "Pillar of the Caged God", baseName: "Long Quarterstaff", type: "Warstaff" },
      ...fullItems.slice(2),
    ];
    const full2hMd = formatItemsMarkdown({
      slots: makeStandardSlots(full2hSwap, { useSecondWeaponSet: true }),
      items: full2hItems,
    });
    assert.equal(full2hMd.split("\n").at(-1), "Empty slots: none (Weapon 2 Swap occupied by 2H)");

    // Single-slot filter must not emit a build-wide empty slots summary.
    const filteredMd = formatItemsMarkdown(
      { slots: [{ name: "Helmet", selItemId: 3, shown: true }], items: [{ id: 3, name: "Helm" }] },
      "Helmet",
    );
    assert.equal(filteredMd.includes("Empty slots:"), false);
  });

  it("keeps empty-slot summary within 120 bytes even when many slots are empty", () => {
    const md = formatItemsMarkdown({
      slots: makeStandardSlots(new Map()),
      items: [],
    });
    const lastLine = md.split("\n").at(-1) ?? "";
    assert.ok(lastLine.startsWith("Empty slots: "));
    assert.ok(Buffer.byteLength(lastLine, "utf8") <= 120, `Exceeded 120B: ${lastLine}`);
    assert.ok(lastLine.includes("more"));
  });
});
