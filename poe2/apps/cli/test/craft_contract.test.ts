// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type {
  ActionEval,
  BasePoolInspectionReport,
  CraftPlan,
  NextStepOutcomesReport,
  StaleBaseWarning,
} from "@pob4agents/craft";
import {
  type BasePoolInspection,
  type CraftActionEval,
  CraftInspectBaseOutputSchema,
  CraftOddsOutputSchema,
  type CraftPlanDto,
  CraftPlanOutputSchema,
  type CraftStaleBaseWarning,
  CraftStaleBaseWarningSchema,
  type NextStepOutcomesReport as NextStepOutcomesDto,
} from "@pob4agents/schema";
import { captureCli } from "./support/cli.js";

// Compile-time half of the contract: the schema type and craft's result type must accept
// each other and have the same keys (so an optional field counts too), and `tsc` fails
// when a field is added, removed or retyped on one side.
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Same<A, B> = Mutual<A, B> extends true ? Mutual<keyof A, keyof B> : false;
const typesMatch: readonly true[] = [
  true satisfies Same<CraftPlan, CraftPlanDto>,
  true satisfies Same<ActionEval, CraftActionEval>,
  true satisfies Same<NextStepOutcomesReport, NextStepOutcomesDto>,
  true satisfies Same<BasePoolInspectionReport, BasePoolInspection>,
  true satisfies Same<StaleBaseWarning, CraftStaleBaseWarning>,
];

describe("@pob4agents/pob2-cli craft --json contract", () => {
  it("plan, odds and inspect --base match their schemas", async () => {
    assert.equal(typesMatch.length, 5);
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-craft-contract-"));
    try {
      const env = {
        POB2_RUNTIME_DIR: runtimeDir,
        POB2_OFFLINE: "1",
        POB2_NO_CHANGELOG_NOTICE: "1",
      };
      const base = ["craft", "plan", "--base", "Sapphire Ring", "--ilvl", "82"];
      const want = ["--want", "Cold Resistance", "--sims", "50", "--json"];

      const plain = await captureCli([...base, ...want], { env });
      assert.equal(plain.code, 0, plain.stdout + plain.stderr);
      const parsed = CraftPlanOutputSchema.strict().parse(JSON.parse(plain.stdout));
      assert.equal(parsed.baseType, "Sapphire Ring");
      assert.ok(parsed.policySteps.length > 0);
      assert.equal(parsed.buyVsCraft, null);

      const withBuy = await captureCli([...base, "--buy-price", "5", ...want], { env });
      assert.equal(withBuy.code, 0, withBuy.stdout + withBuy.stderr);
      const parsedBuy = CraftPlanOutputSchema.strict().parse(JSON.parse(withBuy.stdout));
      assert.equal(parsedBuy.buyPriceEx, 5);
      assert.notEqual(parsedBuy.buyVsCraft, null);

      const odds = await captureCli(
        [
          "craft",
          "odds",
          "--base",
          "Sapphire Ring",
          "--ilvl",
          "82",
          "--want",
          "Cold Resistance",
          "--json",
        ],
        { env },
      );
      assert.equal(odds.code, 0, odds.stdout + odds.stderr);
      const parsedOdds = CraftOddsOutputSchema.strict().parse(JSON.parse(odds.stdout));
      assert.ok(parsedOdds.actions.length > 0);
      assert.ok(parsedOdds.matchedTiers.length > 0);

      const inspect = await captureCli(
        ["craft", "inspect", "--base", "Sapphire Ring", "--ilvl", "82", "--json"],
        { env },
      );
      assert.equal(inspect.code, 0, inspect.stdout + inspect.stderr);
      const parsedInspect = CraftInspectBaseOutputSchema.strict().parse(JSON.parse(inspect.stdout));
      assert.ok(parsedInspect.outcomesReport.outcomes.length > 0);

      const staleFile = path.join(runtimeDir, "stale.txt");
      fs.writeFileSync(
        staleFile,
        "Rarity: RARE\nDoom Shell\nExpert Hexer's Robe\n--------\nItem Level: 82\n--------\n+90 to maximum Life\n",
      );
      const stale = await captureCli(["craft", "inspect", "--file", staleFile, "--json"], { env });
      assert.equal(stale.code, 0, stale.stdout + stale.stderr);
      const staleJson: unknown = JSON.parse(stale.stdout);
      assert.ok(
        typeof staleJson === "object" && staleJson !== null && "staleBaseWarning" in staleJson,
      );
      const warning = CraftStaleBaseWarningSchema.parse(staleJson.staleBaseWarning);
      assert.equal(warning.deprecatedPrefix, "Expert");
    } finally {
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
