// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildDeficitOptionsFromReservations,
  detectDuplicateFreeSpiritGroups,
  parseEngineSpiritReservations,
  solveSpiritPlan,
} from "../src/index.js";

describe("engine spirit breakdown parsing and duplicate free-group detection", () => {
  it("parses exact engine reservations including 100/60/30 active costs, support costs, and noReservation=true item skills summing to 245", () => {
    const rawEntries = [
      {
        groupIndex: 3,
        label: "Eternal Rage",
        name: "Eternal Rage",
        skillId: "EternalRagePlayer",
        reservedFlat: 100,
        totalGroupReservedFlat: 100,
        reservedPercent: 0,
        noReservation: false,
        fromItem: false,
        supports: [],
      },
      {
        groupIndex: 7,
        label: "Berserk",
        name: "Berserk",
        skillId: "BerserkPlayer",
        reservedFlat: 30,
        totalGroupReservedFlat: 55,
        reservedPercent: 0,
        noReservation: false,
        fromItem: false,
        supports: [
          {
            name: "Precision I",
            skillId: "SupportPrecisionPlayer",
            baseFlat: 10,
            reservedFlat: 10,
          },
          {
            name: "Herbalism I",
            skillId: "SupportHerbalismPlayer",
            baseFlat: 15,
            reservedFlat: 15,
          },
        ],
      },
      {
        groupIndex: 11,
        label: "Mirage Archer",
        name: "Mirage Archer",
        skillId: "MirageArcherPlayer",
        reservedFlat: 60,
        totalGroupReservedFlat: 60,
        reservedPercent: 0,
        noReservation: false,
        fromItem: false,
        supports: [],
      },
      {
        groupIndex: 12,
        label: "Herald of Ash",
        name: "Herald of Ash",
        skillId: "HeraldOfAshPlayer",
        reservedFlat: 30,
        totalGroupReservedFlat: 30,
        reservedPercent: 0,
        noReservation: false,
        fromItem: false,
        supports: [],
      },
      {
        groupIndex: 14,
        label: "Eternal Rage",
        name: "Eternal Rage",
        skillId: "EternalRagePlayer",
        reservedFlat: 0,
        totalGroupReservedFlat: 0,
        reservedPercent: 0,
        noReservation: true,
        fromItem: true,
        sourceSlot: "Amulet",
        sourceItemName: "Absent Amulet",
        supports: [],
      },
    ];

    const parsed = parseEngineSpiritReservations(rawEntries);
    assert.equal(parsed.length, 7);
    const sum = parsed.reduce((acc, r) => acc + r.spiritCost, 0);
    assert.equal(sum, 245);

    const freeEntry = parsed.find((r) => r.groupIndex === 14);
    assert.ok(freeEntry !== undefined);
    assert.equal(freeEntry.spiritCost, 0);
    assert.equal(freeEntry.noReservation, true);
    assert.equal(freeEntry.fromItem, true);
    assert.equal(freeEntry.sourceSlot, "Amulet");

    const dups = detectDuplicateFreeSpiritGroups(parsed, -95);
    assert.equal(dups.length, 1);
    const dup = dups[0];
    assert.ok(dup !== undefined);
    assert.equal(dup.skillName, "Eternal Rage");
    assert.equal(dup.manualGroupIndex, 3);
    assert.equal(dup.freeGroupIndex, 14);
    assert.equal(dup.freeSourceSlot, "Amulet");
    assert.equal(dup.recoverableSpirit, 100);
    assert.equal(dup.unreservedAfterDedup, 5);

    const deficitOpts = buildDeficitOptionsFromReservations(parsed, dups);
    assert.ok(!deficitOpts.some((o) => o.optionId.includes("cut_g14")));
    const plan = solveSpiritPlan({ mode: "deficit", targetSpirit: 95, options: deficitOpts });
    assert.equal(plan.achievedSpirit, 100);
    assert.equal(plan.remainingDeficit, 0);
    assert.equal(plan.selected.length, 1);
    assert.ok(plan.selected[0]?.label.includes("Delete duplicate manual Eternal Rage"));
  });

  it("aggregates active + linked support Spirit for duplicate manual groups and suppresses separate support_disable options", () => {
    const rawEntries = [
      {
        groupIndex: 3,
        label: "Eternal Rage",
        name: "Eternal Rage",
        skillId: "EternalRagePlayer",
        reservedFlat: 100,
        totalGroupReservedFlat: 125,
        reservedPercent: 0,
        noReservation: false,
        fromItem: false,
        supports: [
          {
            name: "Precision I",
            skillId: "SupportPrecisionPlayer",
            baseFlat: 10,
            reservedFlat: 10,
          },
          {
            name: "Herbalism I",
            skillId: "SupportHerbalismPlayer",
            baseFlat: 15,
            reservedFlat: 15,
          },
        ],
      },
      {
        groupIndex: 7,
        label: "Herald of Ash",
        name: "Herald of Ash",
        skillId: "HeraldOfAshPlayer",
        reservedFlat: 30,
        totalGroupReservedFlat: 45,
        reservedPercent: 0,
        noReservation: false,
        fromItem: false,
        supports: [
          {
            name: "Cannibalism",
            skillId: "SupportCannibalismPlayer",
            baseFlat: 15,
            reservedFlat: 15,
          },
        ],
      },
      {
        groupIndex: 14,
        label: "Eternal Rage",
        name: "Eternal Rage",
        skillId: "EternalRagePlayer",
        reservedFlat: 0,
        totalGroupReservedFlat: 0,
        reservedPercent: 0,
        noReservation: true,
        fromItem: true,
        sourceSlot: "Amulet",
        sourceItemName: "Absent Amulet",
        supports: [],
      },
    ];

    const parsed = parseEngineSpiritReservations(rawEntries);
    const dups = detectDuplicateFreeSpiritGroups(parsed, -120);
    assert.equal(dups.length, 1);
    assert.equal(dups[0]?.recoverableSpirit, 125);
    assert.equal(dups[0]?.unreservedAfterDedup, 5);

    const deficitOpts = buildDeficitOptionsFromReservations(parsed, dups);
    const dupOpt = deficitOpts.find((o) => o.optionId === "cut_g3_eternal_rage");
    assert.ok(dupOpt !== undefined);
    assert.equal(dupOpt.spiritDelta, 125);
    assert.match(dupOpt.label, /frees 125 Spirit incl\. supports/);
    assert.equal(
      deficitOpts.some((o) => o.optionId.startsWith("cut_g3_") && o.kind === "support_disable"),
      false,
    );
    assert.equal(
      deficitOpts.some((o) => o.optionId === "cut_g7_cannibalism" && o.kind === "support_disable"),
      true,
    );

    const plan = solveSpiritPlan({ mode: "deficit", targetSpirit: 120, options: deficitOpts });
    assert.equal(plan.achievedSpirit, 125);
    assert.equal(plan.remainingDeficit, 0);
    assert.equal(plan.selected.length, 1);
    assert.equal(plan.selected[0]?.optionId, "cut_g3_eternal_rage");
  });

  it("ignores non-array or malformed entries without falling back to guessed costs", () => {
    assert.deepEqual(parseEngineSpiritReservations(null), []);
    assert.deepEqual(parseEngineSpiritReservations([{ name: "" }]), []);
    assert.deepEqual(detectDuplicateFreeSpiritGroups([], -30), []);
  });
});
