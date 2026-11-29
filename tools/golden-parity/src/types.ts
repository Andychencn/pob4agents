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

export interface CompareOptions {
  readonly ignoreKeys?: ReadonlySet<string>;
  readonly defaultNumericAbsTol?: number;
  readonly pathTolerances?: Readonly<Record<string, NumericTolerance>>;
}

export interface ParityDiff {
  readonly path: string;
  readonly kind:
    | "missing_in_candidate"
    | "extra_in_candidate"
    | "type_mismatch"
    | "value_mismatch"
    | "array_length_mismatch"
    | "exit_code_mismatch";
  readonly oracleValue: unknown;
  readonly candidateValue: unknown;
  readonly detail: string;
}

export interface ParityComparisonResult {
  readonly passed: boolean;
  readonly diffs: readonly ParityDiff[];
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
