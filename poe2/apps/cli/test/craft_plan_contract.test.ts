// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { CraftPlan } from "@pob4agents/craft";
import { type CliRunOptions, runCli } from "@pob4agents/pob2-cli";
import { type CraftPlanDto, CraftPlanOutputSchema } from "@pob4agents/schema";

// Compile-time half of the contract: the schema type and craft's result type must accept
// each other, so a field added, removed or retyped on one side fails `tsc`.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const planTypesMatch: Same<CraftPlan, CraftPlanDto> = true;

async function captureCli(
  argv: readonly string[],
  options: CliRunOptions,
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(
    argv,
    {
      stdout: (chunk) => {
        stdout += chunk;
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
    },
    options,
  );
  return { code, stdout, stderr };
}

describe("@pob4agents/pob2-cli craft plan --json contract", () => {
  it("matches CraftPlanOutputSchema with and without a buy price", async () => {
    assert.equal(planTypesMatch, true);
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
      const parsed = CraftPlanOutputSchema.parse(JSON.parse(plain.stdout));
      assert.equal(parsed.baseType, "Sapphire Ring");
      assert.ok(parsed.policySteps.length > 0);
      assert.equal(parsed.buyVsCraft, null);

      const withBuy = await captureCli([...base, "--buy-price", "5", ...want], { env });
      assert.equal(withBuy.code, 0, withBuy.stdout + withBuy.stderr);
      const parsedBuy = CraftPlanOutputSchema.parse(JSON.parse(withBuy.stdout));
      assert.equal(parsedBuy.buyPriceEx, 5);
      assert.notEqual(parsedBuy.buyVsCraft, null);
    } finally {
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
