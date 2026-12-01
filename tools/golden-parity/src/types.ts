export type ParityTrackId = "oracle" | "candidate";

export interface CommandSpec {
  readonly bin: string;
  readonly args: readonly string[];
}

export interface CommandRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly elapsedMs: number;
  readonly json: unknown;
  readonly jsonError: string | null;
  readonly spawnError: string | null;
}

export interface ParityPaths {
  readonly repoRoot: string;
  readonly pythonOracleDir: string;
  readonly tsCandidateDir: string;
  readonly poe2AssetsDir: string;
  readonly poe2LuaDir: string;
  readonly poe2DataDir: string;
  readonly weightsGzPath: string;
  readonly metaFixtureDir: string;
  readonly driftedMetaDir: string;
  readonly fixturesDir: string;
  readonly buildsDir: string;
  readonly tabletsDir: string;
  readonly tabletsManifestPath: string;
  readonly riskySummaryPath: string;
  readonly waystoneBricksPath: string;
  readonly workloadsDir: string;
  readonly craftCasesPath: string;
  readonly relicPoolPath: string;
  readonly chaosPayloadsPath: string;
}

export interface ParityTarget {
  readonly id: ParityTrackId;
  readonly label: string;
  readonly ready: boolean;
  readonly runtimeDir: string;
  readonly env: Readonly<Record<string, string>>;
  readonly buildCommand: (cliArgs: readonly string[]) => CommandSpec;
}

export interface NumericTolerance {
  readonly abs?: number;
  readonly rel?: number;
}

export type TighteningId = "TG-TS1" | "TG-TS2" | "TG-TS3" | "TG-TS4" | "TG-TS5";

/**
 * Declares an intentional TS hardening contract (`#TG-TS1 ~ #TG-TS5`) where the TypeScript
 * CLI is expected to tighten behavior (e.g. `exit 1` with a structured error code) compared
 * against the frozen Python Oracle (`rc=0`), so parity verifies the tightened invariant
 * instead of failing with a false `exit_code_mismatch`.
 */
export interface IntentionalTighteningRule {
  readonly id: TighteningId;
  readonly oracleExitCode: number;
  readonly candidateExitCode: number;
  readonly expectedCandidateCodes: readonly string[];
  readonly requireZeroEchoOf?: string;
  readonly description: string;
}

export const INTENTIONAL_TIGHTENING_RULES = {
  TG_TS1_INLINE_INPUT_GUARD: {
    id: "TG-TS1",
    oracleExitCode: 0,
    candidateExitCode: 1,
    expectedCandidateCodes: ["POE2-INPUT-TOO-LARGE"],
    description:
      "Reject >4,096-char bare inline CLI inputs with POE2-INPUT-TOO-LARGE (exit 1) and zero input echo.",
  },
  TG_TS2_SANDBOX_AND_PRECHECK: {
    id: "TG-TS2",
    oracleExitCode: 0,
    candidateExitCode: 1,
    expectedCandidateCodes: ["POE2-RUNTIME-DIR-PERMISSION", "POE2-BOOTSTRAP-PRECHECK-FAILED"],
    description:
      "Emit structured POB2_RUNTIME_DIR permission escape guidance or 5s bootstrap precheck failure.",
  },
  TG_TS3_NO_OP_FAIL_FAST: {
    id: "TG-TS3",
    oracleExitCode: 0,
    candidateExitCode: 1,
    expectedCandidateCodes: ["POE2-NO-OP"],
    description:
      "Fail-fast exit 1 (POE2-NO-OP) on silent no-op what-if mutations such as empty ops or set_skill_weapon_set noOp:true.",
  },
} as const satisfies Readonly<Record<string, IntentionalTighteningRule>>;

export interface CompareOptions {
  readonly ignoreKeys?: ReadonlySet<string>;
  readonly defaultNumericAbsTol?: number;
  readonly pathTolerances?: Readonly<Record<string, NumericTolerance>>;
  readonly intentionalTightening?: IntentionalTighteningRule;
}

export interface ParityDiff {
  readonly path: string;
  readonly kind:
    | "missing_in_candidate"
    | "extra_in_candidate"
    | "type_mismatch"
    | "value_mismatch"
    | "array_length_mismatch"
    | "exit_code_mismatch"
    | "tightening_violation";
  readonly oracleValue: unknown;
  readonly candidateValue: unknown;
  readonly detail: string;
}

export interface ParityComparisonResult {
  readonly passed: boolean;
  readonly diffs: readonly ParityDiff[];
  readonly tighteningApplied?: TighteningId;
}

export interface ParityCheckRecord {
  readonly name: string;
  readonly passed: boolean;
  readonly skipped: boolean;
  readonly detail: string;
  readonly diffs: readonly ParityDiff[];
}

export interface ParitySuiteReport {
  readonly suite: "fixtures" | "smoke" | "all";
  readonly ok: boolean;
  readonly oracleReady: boolean;
  readonly candidateReady: boolean;
  readonly passedCount: number;
  readonly failedCount: number;
  readonly skippedCount: number;
  readonly checks: readonly ParityCheckRecord[];
}

export const DEFAULT_VOLATILE_KEYS: ReadonlySet<string> = new Set([
  "pid",
  "started_at",
  "elapsedMs",
  "stateFile",
  "benchElapsedMs",
  "usPerIter",
  "runtimeDir",
]);

export const GOLDEN_PRIMARY_DPS = 123_729.4658;
export const DPS_TOLERANCE_RATIO = 0.001;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
