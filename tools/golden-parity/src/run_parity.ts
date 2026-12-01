#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  discoverRepoRoot,
  resolveCandidateTarget,
  resolveOracleTarget,
  resolveParityPaths,
  runCommandSync,
} from "./oracle.js";
import {
  isRecord,
  type ParityCheckRecord,
  type ParityPaths,
  type ParitySuiteReport,
} from "./types.js";

function readJson(filePath: string): unknown {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

export function verifyGoldenFixtures(paths: ParityPaths): ParityCheckRecord[] {
  const checks: ParityCheckRecord[] = [];

  // 1. Tablet manifest + 10 Ctrl+C sample files
  try {
    const manifest = readJson(paths.tabletsManifestPath);
    const cases = isRecord(manifest) && Array.isArray(manifest.cases) ? manifest.cases : [];
    const missingFiles: string[] = [];
    for (const entry of cases) {
      if (!isRecord(entry) || typeof entry.file !== "string") {
        missingFiles.push("<invalid-case-entry>");
        continue;
      }
      const fp = path.join(paths.tabletsDir, entry.file);
      if (!fs.existsSync(fp)) {
        missingFiles.push(entry.file);
      }
    }
    const ok = cases.length === 10 && missingFiles.length === 0;
    checks.push({
      name: "fixtures.tablets_manifest",
      passed: ok,
      skipped: false,
      detail: ok
        ? `verified ${cases.length} tablet cases and fixture files`
        : `cases=${cases.length}, missing=${JSON.stringify(missingFiles)}`,
      diffs: [],
    });
  } catch (err) {
    checks.push({
      name: "fixtures.tablets_manifest",
      passed: false,
      skipped: false,
      detail: err instanceof Error ? err.message : String(err),
      diffs: [],
    });
  }

  // 2. Waystone bricks + risky build summary
  try {
    const bricksDoc = readJson(paths.waystoneBricksPath);
    const riskyDoc = readJson(paths.riskySummaryPath);
    const bricks = isRecord(bricksDoc) && Array.isArray(bricksDoc.bricks) ? bricksDoc.bricks : [];
    const decoys = isRecord(bricksDoc) && Array.isArray(bricksDoc.decoys) ? bricksDoc.decoys : [];
    const riskyOk = isRecord(riskyDoc) && riskyDoc.game === "poe2" && riskyDoc.ok === true;
    const ok = bricks.length >= 12 && decoys.length > 0 && riskyOk;
    checks.push({
      name: "fixtures.builds",
      passed: ok,
      skipped: false,
      detail: `bricks=${bricks.length}, decoys=${decoys.length}, riskySummaryOk=${riskyOk}`,
      diffs: [],
    });
  } catch (err) {
    checks.push({
      name: "fixtures.builds",
      passed: false,
      skipped: false,
      detail: err instanceof Error ? err.message : String(err),
      diffs: [],
    });
  }

  // 3. Workloads: craft_cases.json (3 cases), relic_pool_45.json (45 relics + exact dyadic density), chaos_payloads.json (23 cases incl. #TG-TS1/#TG-TS2)
  try {
    const craftDoc = readJson(paths.craftCasesPath);
    const relicDoc = readJson(paths.relicPoolPath);
    const chaosDoc = readJson(paths.chaosPayloadsPath);

    const craftCases = isRecord(craftDoc) && Array.isArray(craftDoc.cases) ? craftDoc.cases : [];
    const relics = isRecord(relicDoc) && Array.isArray(relicDoc.relics) ? relicDoc.relics : [];
    const chaosCases = isRecord(chaosDoc) && Array.isArray(chaosDoc.cases) ? chaosDoc.cases : [];

    const badDyadic: string[] = [];
    for (const relic of relics) {
      if (!isRecord(relic)) {
        continue;
      }
      const width = typeof relic.width === "number" ? relic.width : 0;
      const height = typeof relic.height === "number" ? relic.height : 0;
      const score = typeof relic.score === "number" ? relic.score : 0;
      if (width * height === 3 && score % 3 !== 0) {
        badDyadic.push(String(relic.id));
      }
    }

    const chaosById = new Map<string, Record<string, unknown>>();
    for (const entry of chaosCases) {
      if (isRecord(entry) && typeof entry.id === "string") {
        chaosById.set(entry.id, entry);
      }
    }
    const c21Payload = chaosById.get("C21")?.payload;
    const c22Payload = chaosById.get("C22")?.payload;
    const c23Payload = chaosById.get("C23")?.payload;
    const tgCasesOk =
      isRecord(c21Payload) &&
      typeof c21Payload.rawProxyUrl === "string" &&
      c21Payload.rawProxyUrl.includes(":notaport") &&
      isRecord(c22Payload) &&
      typeof c22Payload.rawProxyUrl === "string" &&
      c22Payload.rawProxyUrl.includes(":99999") &&
      isRecord(c23Payload) &&
      typeof c23Payload.inlineInput === "string" &&
      [...c23Payload.inlineInput].length > 4096;

    const ok =
      craftCases.length === 3 &&
      relics.length === 45 &&
      badDyadic.length === 0 &&
      chaosCases.length >= 23 &&
      tgCasesOk;
    checks.push({
      name: "fixtures.workloads",
      passed: ok,
      skipped: false,
      detail: `craftCases=${craftCases.length}, relics=${relics.length}, badDyadic=${badDyadic.length}, chaosCases=${chaosCases.length}, tgCasesOk=${tgCasesOk}`,
      diffs: [],
    });
  } catch (err) {
    checks.push({
      name: "fixtures.workloads",
      passed: false,
      skipped: false,
      detail: err instanceof Error ? err.message : String(err),
      diffs: [],
    });
  }

  // 4. SSOT weights + Trade2 meta fixture directory presence
  const weightsOk = fs.existsSync(paths.weightsGzPath);
  const metaOk =
    fs.existsSync(path.join(paths.metaFixtureDir, "intl_stats.json")) &&
    fs.existsSync(path.join(paths.driftedMetaDir, "intl_stats.json"));
  checks.push({
    name: "fixtures.ssot_and_meta_links",
    passed: weightsOk && metaOk,
    skipped: false,
    detail: `weightsGz=${weightsOk}, trade2Meta=${metaOk}`,
    diffs: [],
  });

  return checks;
}

export function runSmokeParity(paths: ParityPaths): {
  oracleReady: boolean;
  candidateReady: boolean;
  checks: ParityCheckRecord[];
} {
  const oracle = resolveOracleTarget(paths);
  const candidate = resolveCandidateTarget(paths);
  const checks: ParityCheckRecord[] = [];

  if (!oracle.ready || !candidate.ready) {
    checks.push({
      name: "smoke.cli_help_and_version",
      passed: true,
      skipped: true,
      detail: `Skipped live CLI smoke (oracleReady=${oracle.ready}, candidateReady=${candidate.ready})`,
      diffs: [],
    });
    return { oracleReady: oracle.ready, candidateReady: candidate.ready, checks };
  }

  const oracleHelp = runCommandSync(oracle.buildCommand(["--help"]), {
    cwd: paths.repoRoot,
    env: oracle.env,
    timeoutMs: 30_000,
  });
  const candHelp = runCommandSync(candidate.buildCommand(["--help"]), {
    cwd: paths.repoRoot,
    env: candidate.env,
    timeoutMs: 30_000,
  });
  const helpOk =
    oracleHelp.exitCode === 0 &&
    candHelp.exitCode === 0 &&
    oracleHelp.stdout.trim().length > 0 &&
    candHelp.stdout.trim().length > 0;
  checks.push({
    name: "smoke.cli_help",
    passed: helpOk,
    skipped: false,
    detail: `oracleExit=${oracleHelp.exitCode}, candidateExit=${candHelp.exitCode}`,
    diffs: [],
  });

  const oracleVer = runCommandSync(oracle.buildCommand(["--version"]), {
    cwd: paths.repoRoot,
    env: oracle.env,
    timeoutMs: 30_000,
  });
  const candVer = runCommandSync(candidate.buildCommand(["--version"]), {
    cwd: paths.repoRoot,
    env: candidate.env,
    timeoutMs: 30_000,
  });
  const verOk =
    oracleVer.exitCode === 0 &&
    candVer.exitCode === 0 &&
    oracleVer.stdout.trim().length > 0 &&
    candVer.stdout.trim().length > 0;
  checks.push({
    name: "smoke.cli_version",
    passed: verOk,
    skipped: false,
    detail: `oracle="${oracleVer.stdout.trim()}", candidate="${candVer.stdout.trim()}"`,
    diffs: [],
  });

  return { oracleReady: oracle.ready, candidateReady: candidate.ready, checks };
}

export function runParitySuite(
  suite: "fixtures" | "smoke" | "all",
  repoRoot = discoverRepoRoot(),
): ParitySuiteReport {
  const paths = resolveParityPaths(repoRoot);
  const checks: ParityCheckRecord[] = [];
  let oracleReady = resolveOracleTarget(paths).ready;
  let candidateReady = resolveCandidateTarget(paths).ready;

  if (suite === "fixtures" || suite === "all") {
    checks.push(...verifyGoldenFixtures(paths));
  }
  if (suite === "smoke" || suite === "all") {
    const smoke = runSmokeParity(paths);
    oracleReady = smoke.oracleReady;
    candidateReady = smoke.candidateReady;
    checks.push(...smoke.checks);
  }

  const passedCount = checks.filter((c) => c.passed && !c.skipped).length;
  const skippedCount = checks.filter((c) => c.skipped).length;
  const failedCount = checks.filter((c) => !c.passed).length;

  return {
    suite,
    ok: failedCount === 0,
    oracleReady,
    candidateReady,
    passedCount,
    failedCount,
    skippedCount,
    checks,
  };
}

interface ParityCliArgs {
  readonly suite: "fixtures" | "smoke" | "all";
  readonly root: string;
  readonly json: boolean;
  readonly help: boolean;
}

function parseArgs(argv: readonly string[]): ParityCliArgs {
  let suite: "fixtures" | "smoke" | "all" = "fixtures";
  let root = discoverRepoRoot();
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--suite") {
      const next = argv[i + 1];
      if (next !== "fixtures" && next !== "smoke" && next !== "all") {
        throw new Error(`Invalid --suite value '${String(next)}' (expected fixtures|smoke|all)`);
      }
      suite = next;
      i += 1;
    } else if (arg === "--root") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("-")) {
        throw new Error("Missing directory path after --root");
      }
      root = path.resolve(next);
      i += 1;
    } else if (arg !== undefined) {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { suite, root, json, help };
}

export function runParityCli(argv: readonly string[]): number {
  let args: ParityCliArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`golden-parity argument error: ${msg}`);
    return 1;
  }

  if (args.help) {
    console.log(
      "Usage: golden-parity [--suite fixtures|smoke|all] [--root <dir>] [--json] [--help]",
    );
    return 0;
  }

  const report = runParitySuite(args.suite, args.root);
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const check of report.checks) {
      const tag = check.skipped ? "SKIP" : check.passed ? "PASS" : "FAIL";
      console.log(`[${tag}] ${check.name}: ${check.detail}`);
    }
    console.log(
      `GOLDEN-PARITY (${report.suite}): passed=${report.passedCount} skipped=${report.skippedCount} failed=${report.failedCount}`,
    );
  }

  return report.ok ? 0 : 1;
}

const isMainEntry =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainEntry) {
  process.exitCode = runParityCli(process.argv.slice(2));
}
