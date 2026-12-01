// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { compareCommandResults, compareParityJson, validateEnvelope } from "./comparator.js";
import {
  createTempWorkDir,
  hasRegisteredCommand,
  probeCandidateCommands,
  removeDirSafe,
  resolveCandidateTarget,
  resolveOracleTarget,
  runCommandAsync,
} from "./oracle.js";
import {
  normalizeCraftInspect,
  normalizeCraftOdds,
  normalizeCraftPlan,
  normalizeGroundOutput,
  normalizeSpiritPack,
  normalizeVersionOutput,
} from "./oracle_normalizers.js";
import { runTighteningAndEmpiricalDiffs } from "./oracle_tightenings.js";
import {
  isRecord,
  type ParityCheckRecord,
  type ParityPaths,
  type ParityTarget,
  type RegisteredCommandsMap,
} from "./types.js";

const SAMPLE_EN_RARE_BOW = [
  "Item Class: Bow",
  "Rarity: Rare",
  "Rare Bow",
  "Warmonger Bow",
  "--------",
  "Item Level: 82",
  "--------",
  "144% increased Physical Damage",
  "Adds 26 to 44 Physical Damage",
  "15% increased Attack Speed",
  "+3% to Critical Hit Chance",
  "",
].join("\n");

async function runBoth(
  paths: ParityPaths,
  oracle: ParityTarget,
  candidate: ParityTarget,
  args: readonly string[],
  timeoutMs = 30_000,
) {
  const [oracleRes, candRes] = await Promise.all([
    runCommandAsync(oracle.buildCommand(args), { cwd: paths.repoRoot, env: oracle.env, timeoutMs }),
    runCommandAsync(candidate.buildCommand(args), {
      cwd: paths.repoRoot,
      env: candidate.env,
      timeoutMs,
    }),
  ]);
  return { oracleRes, candRes };
}

async function runMetaAndCraftDiffs(
  paths: ParityPaths,
  oracle: ParityTarget,
  candidate: ParityTarget,
  tmpDir: string,
): Promise<ParityCheckRecord[]> {
  const checks: ParityCheckRecord[] = [];

  // 1. --version --json
  const ver = await runBoth(paths, oracle, candidate, ["--version", "--json"]);
  const verEnvErrs = validateEnvelope(ver.candRes.json, true);
  const verCmp = compareParityJson(
    normalizeVersionOutput(ver.oracleRes.stdout, ver.oracleRes.json),
    normalizeVersionOutput(ver.candRes.stdout, ver.candRes.json),
  );
  checks.push({
    name: "oracle.version",
    passed:
      ver.oracleRes.exitCode === 0 &&
      ver.candRes.exitCode === 0 &&
      verEnvErrs.length === 0 &&
      verCmp.passed,
    skipped: false,
    detail:
      verCmp.passed && verEnvErrs.length === 0
        ? "Python Oracle vs TS Candidate --version matched (TS JSON envelope valid)"
        : [...verEnvErrs, ...verCmp.diffs.map((d) => d.detail)].join(" | "),
    diffs: verCmp.diffs,
  });

  // 2. about --json
  const about = await runBoth(paths, oracle, candidate, ["about", "--json"]);
  const aboutCmp = compareCommandResults(about.oracleRes, about.candRes);
  checks.push({
    name: "oracle.about",
    passed: aboutCmp.passed,
    skipped: false,
    detail: aboutCmp.passed
      ? "exact Python Oracle vs TS Candidate parity on about --json"
      : aboutCmp.diffs.map((d) => d.detail).join(" | "),
    diffs: aboutCmp.diffs,
  });

  // 3. craft inspect --json
  const bowFile = path.join(tmpDir, "en_rare_bow.txt");
  fs.writeFileSync(bowFile, SAMPLE_EN_RARE_BOW, "utf8");
  const ci = await runBoth(paths, oracle, candidate, [
    "craft",
    "inspect",
    "--file",
    bowFile,
    "--json",
  ]);
  const ciCmp = compareParityJson(
    normalizeCraftInspect(ci.oracleRes.json),
    normalizeCraftInspect(ci.candRes.json),
  );
  checks.push({
    name: "oracle.craft_inspect",
    passed: ci.oracleRes.exitCode === 0 && ci.candRes.exitCode === 0 && ciCmp.passed,
    skipped: false,
    detail: ciCmp.passed
      ? "exact Python Oracle vs TS Candidate parity on craft inspect (4 mods + whittlingPreview)"
      : ciCmp.diffs
          .slice(0, 4)
          .map((d) => `${d.path}: ${d.detail}`)
          .join(" | "),
    diffs: ciCmp.diffs,
  });

  // 4. craft odds --json
  const odds = await runBoth(paths, oracle, candidate, [
    "craft",
    "odds",
    "--base",
    "Attuned Wand",
    "--ilvl",
    "82",
    "--want",
    "T2 Spell Damage",
    "--lever",
    "Exalted Orb",
    "--json",
  ]);
  const oddsCmp = compareParityJson(
    normalizeCraftOdds(odds.oracleRes.json),
    normalizeCraftOdds(odds.candRes.json),
    { defaultNumericAbsTol: 1e-5 },
  );
  checks.push({
    name: "oracle.craft_odds",
    passed: odds.oracleRes.exitCode === 0 && odds.candRes.exitCode === 0 && oddsCmp.passed,
    skipped: false,
    detail: oddsCmp.passed
      ? "exact Python Oracle vs TS Candidate parity on craft odds (T2 Spell Damage, Exalted Orb)"
      : oddsCmp.diffs
          .slice(0, 4)
          .map((d) => `${d.path}: ${d.detail}`)
          .join(" | "),
    diffs: oddsCmp.diffs,
  });

  // 5. craft plan --json
  const plan = await runBoth(
    paths,
    oracle,
    candidate,
    [
      "craft",
      "plan",
      "--base",
      "Attuned Wand",
      "--ilvl",
      "82",
      "--want",
      "T2 Spell Damage",
      "--json",
    ],
    45_000,
  );
  const planCmp = compareParityJson(
    normalizeCraftPlan(plan.oracleRes.json),
    normalizeCraftPlan(plan.candRes.json),
    {
      defaultNumericAbsTol: 1e-4,
      pathTolerances: {
        "$.expectedCostEx": { rel: 0.2 },
        "$.p50CostEx": { rel: 0.25 },
        "$.p80CostEx": { rel: 0.25 },
        "$.p95CostEx": { rel: 0.3 },
        "$.restartRate": { abs: 0.05 },
        "$.candidateActions[0].expectedCostPerHitEx": { abs: 0.1 },
        "$.candidateActions[1].expectedCostPerHitEx": { abs: 0.1 },
        "$.candidateActions[2].expectedCostPerHitEx": { abs: 0.1 },
        "$.candidateActions[3].expectedCostPerHitEx": { abs: 0.1 },
      },
    },
  );
  checks.push({
    name: "oracle.craft_plan",
    passed: plan.oracleRes.exitCode === 0 && plan.candRes.exitCode === 0 && planCmp.passed,
    skipped: false,
    detail: planCmp.passed
      ? "Python Oracle vs TS Candidate parity on craft plan (exact Bellman states/iters/policy + MC bounds)"
      : planCmp.diffs
          .slice(0, 4)
          .map((d) => `${d.path}: ${d.detail}`)
          .join(" | "),
    diffs: planCmp.diffs,
  });

  return checks;
}

async function runRebalanceDiffs(
  paths: ParityPaths,
  oracle: ParityTarget,
  candidate: ParityTarget,
): Promise<ParityCheckRecord[]> {
  const checks: ParityCheckRecord[] = [];

  // 6. spirit --budget 100 --json
  const spirit = await runBoth(paths, oracle, candidate, ["spirit", "--budget", "100", "--json"]);
  const spiritCmp = compareParityJson(
    normalizeSpiritPack(spirit.oracleRes.json),
    normalizeSpiritPack(spirit.candRes.json),
    { defaultNumericAbsTol: 1e-4 },
  );
  checks.push({
    name: "oracle.spirit",
    passed: spirit.oracleRes.exitCode === 0 && spirit.candRes.exitCode === 0 && spiritCmp.passed,
    skipped: false,
    detail: spiritCmp.passed
      ? "exact Python Oracle vs TS Candidate parity on spirit --budget 100 --json"
      : spiritCmp.diffs
          .slice(0, 4)
          .map((d) => `${d.path}: ${d.detail}`)
          .join(" | "),
    diffs: spiritCmp.diffs,
  });

  // 7. fix-gaps offline contract parity
  const [pyHelp, tsFix] = await Promise.all([
    runCommandAsync(oracle.buildCommand(["fix-gaps", "--help"]), {
      cwd: paths.repoRoot,
      env: oracle.env,
      timeoutMs: 20_000,
    }),
    runCommandAsync(
      candidate.buildCommand(["fix-gaps", "--build-summary", paths.riskySummaryPath, "--json"]),
      { cwd: paths.repoRoot, env: candidate.env, timeoutMs: 20_000 },
    ),
  ]);
  const fixPolicy = isRecord(tsFix.json) ? tsFix.json.policy : null;
  const fixAuditPolicy =
    isRecord(tsFix.json) && isRecord(tsFix.json.resistanceAuditAfter)
      ? tsFix.json.resistanceAuditAfter.policy
      : null;
  const fixOk =
    pyHelp.exitCode === 0 &&
    tsFix.exitCode === 0 &&
    validateEnvelope(tsFix.json, true).length === 0 &&
    fixPolicy === "cap_plus_overcap_buffer_no_equalization" &&
    fixAuditPolicy === "cap_plus_overcap_buffer_no_equalization";
  checks.push({
    name: "oracle.fix_gaps",
    passed: fixOk,
    skipped: false,
    detail: fixOk
      ? "verified fix-gaps surface + TS offline --build-summary policy=cap_plus_overcap_buffer_no_equalization"
      : `pyHelpExit=${pyHelp.exitCode}, tsExit=${tsFix.exitCode}, policy=${String(fixPolicy)}`,
    diffs: [],
  });

  return checks;
}

async function runMountedOptionalCommandDiffs(
  paths: ParityPaths,
  oracle: ParityTarget,
  candidate: ParityTarget,
  registered: RegisteredCommandsMap,
): Promise<ParityCheckRecord[]> {
  const checks: ParityCheckRecord[] = [];

  // 8. ground spirit --json
  if (!hasRegisteredCommand(registered, "ground")) {
    checks.push({
      name: "oracle.ground",
      passed: true,
      skipped: true,
      detail:
        "Skipped oracle.ground: 'ground' subcommand not mounted on Candidate yet (pre-w1e-cli-full)",
      diffs: [],
    });
  } else {
    const gr = await runBoth(paths, oracle, candidate, ["ground", "spirit", "--json"]);
    const grCmp = compareParityJson(
      normalizeGroundOutput(gr.oracleRes.json),
      normalizeGroundOutput(gr.candRes.json),
    );
    checks.push({
      name: "oracle.ground",
      passed: gr.oracleRes.exitCode === 0 && gr.candRes.exitCode === 0 && grCmp.passed,
      skipped: false,
      detail: grCmp.passed
        ? "exact Python Oracle vs TS Candidate parity on ground spirit --json"
        : grCmp.diffs
            .slice(0, 4)
            .map((d) => `${d.path}: ${d.detail}`)
            .join(" | "),
      diffs: grCmp.diffs,
    });
  }

  // 9. trade link --json
  if (!hasRegisteredCommand(registered, "trade", "link")) {
    checks.push({
      name: "oracle.trade_link",
      passed: true,
      skipped: true,
      detail:
        "Skipped oracle.trade_link: 'trade link' subcommand not mounted on Candidate yet (pre-w1e-cli-full)",
      diffs: [],
    });
  } else {
    const statusProbe = await runBoth(paths, oracle, candidate, [
      "trade",
      "link",
      "--slot",
      "Helmet",
      "--status",
      "available",
      "--json",
    ]);
    const cookieRes = await runCommandAsync(
      candidate.buildCommand([
        "trade",
        "link",
        "--slot",
        "Helmet",
        "--cookie",
        "ORACLE_TEST_SECRET_999",
        "--json",
      ]),
      { cwd: paths.repoRoot, env: candidate.env, timeoutMs: 20_000 },
    );
    const helpBoth = await runBoth(paths, oracle, candidate, ["trade", "link", "--help"]);
    const statusBlockedBoth =
      statusProbe.oracleRes.exitCode !== 0 &&
      statusProbe.candRes.exitCode === 1 &&
      isRecord(statusProbe.candRes.json) &&
      statusProbe.candRes.json.ok === false;
    const cookieBlocked =
      cookieRes.exitCode === 1 &&
      isRecord(cookieRes.json) &&
      cookieRes.json.code === "POE2-COOKIE-LEAK-BLOCK" &&
      !cookieRes.stdout.includes("ORACLE_TEST_SECRET_999") &&
      !cookieRes.stderr.includes("ORACLE_TEST_SECRET_999");
    const helpOk =
      helpBoth.oracleRes.exitCode === 0 &&
      helpBoth.candRes.exitCode === 0 &&
      !helpBoth.candRes.stdout.includes("--status");
    const ok = statusBlockedBoth && cookieBlocked && helpOk;
    checks.push({
      name: "oracle.trade_link",
      passed: ok,
      skipped: false,
      detail: ok
        ? "verified trade link parity: both tracks reject --status (securable hard-lock), TS blocks --cookie with zero leak"
        : `statusBlockedBoth=${statusBlockedBoth}, cookieBlocked=${cookieBlocked}, helpOk=${helpOk}`,
      diffs: [],
    });
  }

  return checks;
}

export async function runOracleParity(paths: ParityPaths): Promise<{
  readonly oracleReady: boolean;
  readonly candidateReady: boolean;
  readonly checks: ParityCheckRecord[];
}> {
  const oracle = resolveOracleTarget(paths);
  const candidate = resolveCandidateTarget(paths);

  if (!oracle.ready || !candidate.ready) {
    return {
      oracleReady: oracle.ready,
      candidateReady: candidate.ready,
      checks: [
        {
          name: "oracle.diff_suite",
          passed: true,
          skipped: true,
          detail: `Skipped Python Oracle vs TS diff (oracleReady=${oracle.ready}, candidateReady=${candidate.ready})`,
          diffs: [],
        },
      ],
    };
  }

  const registered = probeCandidateCommands(candidate, paths.repoRoot);
  const tmpDir = createTempWorkDir("pob2-oracle-parity-");
  try {
    const checks: ParityCheckRecord[] = [];
    checks.push(...(await runMetaAndCraftDiffs(paths, oracle, candidate, tmpDir)));
    checks.push(...(await runRebalanceDiffs(paths, oracle, candidate)));
    checks.push(...(await runMountedOptionalCommandDiffs(paths, oracle, candidate, registered)));
    checks.push(...(await runTighteningAndEmpiricalDiffs(paths, oracle, candidate, tmpDir)));
    return { oracleReady: true, candidateReady: true, checks };
  } finally {
    removeDirSafe(tmpDir);
  }
}
