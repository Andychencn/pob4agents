import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareCommandResults,
  compareJsonValues,
  sameKeySet,
  validateGteRegex,
  validateTabletInspectOutput,
  validateWaystoneRegexOutput,
} from "../src/comparator.js";
import {
  buildTargetEnv,
  discoverRepoRoot,
  parseJsonStdout,
  resolveCandidateTarget,
  resolveOracleTarget,
  resolveParityPaths,
  runCommandAsync,
  runCommandSync,
} from "../src/oracle.js";
import { runParityCli, runParitySuite, verifyGoldenFixtures } from "../src/run_parity.js";
import { DPS_TOLERANCE_RATIO, GOLDEN_PRIMARY_DPS } from "../src/types.js";

describe("golden-parity fixtures, comparator, and Oracle/TS wiring", () => {
  it("verifies all offline golden fixtures, manifests, workloads, and SSOT links", () => {
    const repoRoot = discoverRepoRoot();
    const paths = resolveParityPaths(repoRoot);
    const checks = verifyGoldenFixtures(paths);

    assert.equal(checks.length, 4);
    for (const check of checks) {
      assert.equal(check.passed, true, `${check.name}: ${check.detail}`);
    }

    const report = runParitySuite("fixtures", repoRoot);
    assert.equal(report.ok, true);
    assert.equal(report.failedCount, 0);
    assert.equal(runParityCli(["--suite", "fixtures", "--root", repoRoot]), 0);
  });

  it("diffs Oracle vs Candidate JSON with numeric tolerances and volatile-key ignoring", () => {
    const oraclePayload = {
      ok: true,
      game: "poe2",
      pid: 1001,
      elapsedMs: 12.3,
      primaryDps: GOLDEN_PRIMARY_DPS,
      life: 2409,
      build: { level: 92, className: "Mercenary" },
    };
    const withinTolCandidate = {
      ok: true,
      game: "poe2",
      pid: 9999,
      elapsedMs: 4.1,
      primaryDps: GOLDEN_PRIMARY_DPS * 1.0005,
      life: 2409,
      build: { level: 92, className: "Mercenary" },
    };

    const okCmp = compareJsonValues(oraclePayload, withinTolCandidate, {
      pathTolerances: { "$.primaryDps": { rel: DPS_TOLERANCE_RATIO } },
    });
    assert.equal(okCmp.passed, true, JSON.stringify(okCmp.diffs));

    const driftedCandidate = {
      ok: true,
      game: "poe2",
      primaryDps: GOLDEN_PRIMARY_DPS * 1.02,
      life: "2409",
      build: { level: 92 },
      extraKey: true,
    };
    const badCmp = compareJsonValues(oraclePayload, driftedCandidate, {
      pathTolerances: { "$.primaryDps": { rel: DPS_TOLERANCE_RATIO } },
    });
    assert.equal(badCmp.passed, false);
    assert.ok(badCmp.diffs.some((d) => d.path === "$.primaryDps" && d.kind === "value_mismatch"));
    assert.ok(badCmp.diffs.some((d) => d.path === "$.life" && d.kind === "type_mismatch"));
    assert.ok(
      badCmp.diffs.some((d) => d.path === "$.build.className" && d.kind === "missing_in_candidate"),
    );
    assert.ok(badCmp.diffs.some((d) => d.path === "$.extraKey" && d.kind === "extra_in_candidate"));
  });

  it("validates Gate 2 tablet inspect and Gate 3 regex / gteIntRegex contracts", () => {
    assert.equal(validateGteRegex("[89]\\d|\\d{3,}", 80), null);
    assert.notEqual(validateGteRegex("[789]\\d|\\d{3,}", 80), null);

    assert.equal(sameKeySet({ ok: true, game: "poe2", life: 1 }, ["ok", "game", "life"]), true);
    assert.equal(sameKeySet({ ok: true }, ["ok", "game"]), false);

    const tabletPass = validateTabletInspectOutput(
      {
        ok: true,
        game: "poe2",
        canonicalBase: "Breach Tablet",
        rarity: "Magic",
        uniqueName: null,
        usesRemaining: 10,
        maxUses: 10,
        corrupted: false,
        prefixCount: 1,
        suffixCount: 0,
        openSlots: { openPrefix: 0, openSuffix: 1 },
        verdict: "UPGRADE_CANDIDATE",
        weightDisclosure: "R-10: DropChance=1 weights are undisclosed.",
      },
      {
        canonicalBase: "Breach Tablet",
        rarity: "Magic",
        uniqueName: null,
        usesRemaining: 10,
        maxUses: 10,
        corrupted: false,
        prefixCount: 1,
        suffixCount: 0,
        openPrefix: 0,
        openSuffix: 1,
        verdict: "UPGRADE_CANDIDATE",
        requireWeightDisclosure: true,
      },
    );
    assert.deepEqual(tabletPass, []);

    const tabletFail = validateTabletInspectOutput(
      {
        ok: true,
        game: "poe2",
        canonicalBase: "Breach Tablet",
        rarity: "Magic",
        usesRemaining: 10,
        maxUses: 10,
        verdict: "UPGRADE_CANDIDATE",
        weightDisclosure: "",
      },
      {
        canonicalBase: "Breach Tablet",
        rarity: "Magic",
        usesRemaining: 10,
        maxUses: 10,
        verdict: "UPGRADE_CANDIDATE",
        requireWeightDisclosure: true,
      },
    );
    assert.ok(tabletFail.some((e) => e.includes("weightDisclosure")));

    const targetMap = new Map<string, string>([
      ["no_regen", "Players cannot Regenerate Life, Mana or Energy Shield"],
      ["minus_max_res", "-#% maximum Player Resistances"],
    ]);
    const decoys = ["Monsters fire 2 additional Projectiles"];

    const goodRegex = '"!regen|max" "qu.*([89]\\d|\\d{3,})"';
    const waystonePass = validateWaystoneRegexOutput(
      {
        ok: true,
        game: "poe2",
        regex: goodRegex,
        charCount: [...goodRegex].length,
        maxChars: 50,
        coveredTargets: ["no_regen", "minus_max_res"],
        numericFilters: { minQuant: 80, minQuantRegex: "[89]\\d|\\d{3,}" },
      },
      targetMap,
      decoys,
      80,
    );
    assert.deepEqual(waystonePass, []);

    const leakyRegex = '"!regen|proj"';
    const waystoneFail = validateWaystoneRegexOutput(
      {
        ok: true,
        game: "poe2",
        regex: leakyRegex,
        charCount: [...leakyRegex].length,
        maxChars: 50,
        coveredTargets: ["no_regen"],
      },
      targetMap,
      decoys,
      null,
    );
    assert.ok(waystoneFail.some((e) => e.includes("matched decoy")));
  });

  it("wires Oracle/TS paths, strips POB_* env leakage, and runs end-to-end command parity", async () => {
    const paths = resolveParityPaths(discoverRepoRoot());
    const oracle = resolveOracleTarget(paths);
    const candidate = resolveCandidateTarget(paths);

    assert.equal(oracle.id, "oracle");
    assert.equal(candidate.id, "candidate");
    assert.equal(oracle.env.POB2_OFFLINE, "1");
    assert.equal(
      Object.keys(buildTargetEnv(paths, oracle.runtimeDir)).some((k) => k.startsWith("POB_")),
      false,
    );

    const parsed = parseJsonStdout('noise\n{"ok":true,"game":"poe2"}\n');
    assert.equal(parsed.ok, true);

    const mockOracleRes = runCommandSync({
      bin: process.execPath,
      args: ["-e", 'console.log(JSON.stringify({ok:true,game:"poe2",pid:11,score:965}))'],
    });
    const mockCandRes = await runCommandAsync({
      bin: process.execPath,
      args: ["-e", 'console.log(JSON.stringify({ok:true,game:"poe2",pid:22,score:965}))'],
    });
    const cmp = compareCommandResults(mockOracleRes, mockCandRes);
    assert.equal(cmp.passed, true, JSON.stringify(cmp.diffs));

    const mismatchCand = runCommandSync({
      bin: process.execPath,
      args: ["-e", 'console.log(JSON.stringify({ok:false,game:"poe2"})); process.exit(1);'],
    });
    const badCmp = compareCommandResults(mockOracleRes, mismatchCand);
    assert.equal(badCmp.passed, false);
    assert.ok(badCmp.diffs.some((d) => d.kind === "exit_code_mismatch"));
  });
});
