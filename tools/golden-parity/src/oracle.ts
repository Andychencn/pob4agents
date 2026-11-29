import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import type { CommandRunResult, CommandSpec, ParityPaths, ParityTarget } from "./types.js";

function fileExists(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function discoverRepoRoot(startDir?: string): string {
  let cursor = path.resolve(startDir ?? path.dirname(fileURLToPath(import.meta.url)));
  for (let i = 0; i < 8; i += 1) {
    if (
      fs.existsSync(path.join(cursor, "tools", "golden-parity", "fixtures")) ||
      fs.existsSync(path.join(cursor, "pnpm-workspace.yaml"))
    ) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      break;
    }
    cursor = parent;
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
}

export function resolveParityPaths(repoRoot = discoverRepoRoot()): ParityPaths {
  const root = path.resolve(repoRoot);
  const pythonOracleDir = path.join(root, "python", "pob2_cli");
  const tsCandidateDir = path.join(root, "apps", "pob2-cli");
  const poe2AssetsDir = path.join(pythonOracleDir, "src", "pob2_cli");
  const poe2LuaDir = path.join(poe2AssetsDir, "lua");
  const poe2DataDir = path.join(poe2AssetsDir, "data");
  const metaFixtureDir = path.join(root, "tools", "data-pipeline", "fixtures", "trade2_meta");
  const fixturesDir = path.join(root, "tools", "golden-parity", "fixtures");
  const buildsDir = path.join(fixturesDir, "builds");
  const tabletsDir = path.join(fixturesDir, "tablets");
  const workloadsDir = path.join(fixturesDir, "workloads");

  return {
    repoRoot: root,
    pythonOracleDir,
    tsCandidateDir,
    poe2AssetsDir,
    poe2LuaDir,
    poe2DataDir,
    weightsGzPath: path.join(poe2DataDir, "modsview_weights.json.gz"),
    metaFixtureDir,
    driftedMetaDir: path.join(metaFixtureDir, "drifted_1_0"),
    fixturesDir,
    buildsDir,
    tabletsDir,
    tabletsManifestPath: path.join(tabletsDir, "manifest.json"),
    riskySummaryPath: path.join(buildsDir, "sample_summary_risky.json"),
    waystoneBricksPath: path.join(buildsDir, "waystone_bricks.json"),
    workloadsDir,
    craftCasesPath: path.join(workloadsDir, "craft_cases.json"),
    relicPoolPath: path.join(workloadsDir, "relic_pool_45.json"),
    chaosPayloadsPath: path.join(workloadsDir, "chaos_payloads.json"),
  };
}

export function buildTargetEnv(
  paths: ParityPaths,
  runtimeDir: string,
  extraEnv: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("POB_")) {
      env[key] = value;
    }
  }
  env.POB2_ASSETS_DIR = paths.poe2AssetsDir;
  env.POB2_LUA_DIR = paths.poe2LuaDir;
  env.POB2_RUNTIME_DIR = runtimeDir;
  env.POB2_META_FIXTURE_DIR = paths.metaFixtureDir;
  env.POB2_OFFLINE = "1";
  for (const [key, value] of Object.entries(extraEnv)) {
    env[key] = value;
  }
  return env;
}

function isCommandAvailable(bin: string, args: readonly string[]): boolean {
  try {
    execFileSync(bin, [...args], {
      stdio: "ignore",
      timeout: 3_000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function resolveOracleTarget(paths: ParityPaths = resolveParityPaths()): ParityTarget {
  const runtimeDir = path.join(os.tmpdir(), "pob4agents-parity-oracle");
  const env = buildTargetEnv(paths, runtimeDir);

  const winVenvExe = path.join(paths.pythonOracleDir, ".venv", "Scripts", "pob2.exe");
  const posixVenvExe = path.join(paths.pythonOracleDir, ".venv", "bin", "pob2");
  const pyprojectExists = fileExists(path.join(paths.pythonOracleDir, "pyproject.toml"));

  if (fileExists(winVenvExe)) {
    return {
      id: "oracle",
      label: "Python Oracle (python/pob2_cli .venv)",
      ready: true,
      runtimeDir,
      env,
      buildCommand: (cliArgs) => ({ bin: winVenvExe, args: [...cliArgs] }),
    };
  }

  if (fileExists(posixVenvExe)) {
    return {
      id: "oracle",
      label: "Python Oracle (python/pob2_cli .venv)",
      ready: true,
      runtimeDir,
      env,
      buildCommand: (cliArgs) => ({ bin: posixVenvExe, args: [...cliArgs] }),
    };
  }

  const uvAvailable = pyprojectExists && isCommandAvailable("uv", ["--version"]);
  return {
    id: "oracle",
    label: "Python Oracle (python/pob2_cli via uv)",
    ready: uvAvailable,
    runtimeDir,
    env,
    buildCommand: (cliArgs) => ({
      bin: "uv",
      args: ["run", "--project", paths.pythonOracleDir, "pob2", ...cliArgs],
    }),
  };
}

export function resolveCandidateTarget(paths: ParityPaths = resolveParityPaths()): ParityTarget {
  const runtimeDir = path.join(os.tmpdir(), "pob4agents-parity-candidate");
  const env = buildTargetEnv(paths, runtimeDir);

  const seaExe = path.join(paths.tsCandidateDir, "dist", "pob2-cli.exe");
  const distSrcCliEntry = path.join(paths.tsCandidateDir, "dist", "src", "cli", "index.js");
  const distCliEntry = path.join(paths.tsCandidateDir, "dist", "cli", "index.js");
  const distFlatEntry = path.join(paths.tsCandidateDir, "dist", "index.js");

  if (fileExists(seaExe)) {
    return {
      id: "candidate",
      label: "TypeScript CLI (apps/pob2-cli SEA)",
      ready: true,
      runtimeDir,
      env,
      buildCommand: (cliArgs) => ({ bin: seaExe, args: [...cliArgs] }),
    };
  }

  if (fileExists(distSrcCliEntry)) {
    return {
      id: "candidate",
      label: "TypeScript CLI (apps/pob2-cli dist/src/cli/index.js)",
      ready: true,
      runtimeDir,
      env,
      buildCommand: (cliArgs) => ({
        bin: process.execPath,
        args: [distSrcCliEntry, ...cliArgs],
      }),
    };
  }

  if (fileExists(distCliEntry)) {
    return {
      id: "candidate",
      label: "TypeScript CLI (apps/pob2-cli dist/cli/index.js)",
      ready: true,
      runtimeDir,
      env,
      buildCommand: (cliArgs) => ({
        bin: process.execPath,
        args: [distCliEntry, ...cliArgs],
      }),
    };
  }

  if (fileExists(distFlatEntry)) {
    return {
      id: "candidate",
      label: "TypeScript CLI (apps/pob2-cli dist/index.js)",
      ready: true,
      runtimeDir,
      env,
      buildCommand: (cliArgs) => ({
        bin: process.execPath,
        args: [distFlatEntry, ...cliArgs],
      }),
    };
  }

  return {
    id: "candidate",
    label: "TypeScript CLI (apps/pob2-cli not built)",
    ready: false,
    runtimeDir,
    env,
    buildCommand: (cliArgs) => ({
      bin: process.execPath,
      args: [distSrcCliEntry, ...cliArgs],
    }),
  };
}

export function parseJsonStdout(stdout: string): {
  ok: boolean;
  value: unknown;
  error: string | null;
} {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) {
    return { ok: false, value: null, error: "Empty stdout" };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed), error: null };
  } catch (err) {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return { ok: true, value: JSON.parse(trimmed.slice(start, end + 1)), error: null };
      } catch {
        // Fall through to report the initial parse error.
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, value: null, error: `JSON parse failed: ${msg}` };
  }
}

function readExecErrorField(err: unknown, key: "stdout" | "stderr"): string {
  if (typeof err !== "object" || err === null || !(key in err)) {
    return "";
  }
  const value = Reflect.get(err, key);
  if (typeof value === "string") {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString("utf8");
  }
  return "";
}

function readExecExitCode(err: unknown): number {
  if (typeof err !== "object" || err === null || !("status" in err)) {
    return -1;
  }
  const status = Reflect.get(err, "status");
  return typeof status === "number" ? status : -1;
}

export function runCommandSync(
  cmd: CommandSpec,
  options: {
    readonly env?: Readonly<Record<string, string>>;
    readonly cwd?: string;
    readonly timeoutMs?: number;
  } = {},
): CommandRunResult {
  const t0 = performance.now();
  try {
    const stdout = execFileSync(cmd.bin, [...cmd.args], {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.env !== undefined ? { env: options.env } : {}),
      encoding: "utf8",
      timeout: options.timeoutMs ?? 60_000,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const parsed = parseJsonStdout(stdout);
    return {
      exitCode: 0,
      stdout,
      stderr: "",
      elapsedMs: performance.now() - t0,
      json: parsed.ok ? parsed.value : null,
      jsonError: parsed.error,
      spawnError: null,
    };
  } catch (err) {
    const stdout = readExecErrorField(err, "stdout");
    const stderr = readExecErrorField(err, "stderr");
    const exitCode = readExecExitCode(err);
    const parsed = parseJsonStdout(stdout);
    const spawnError = err instanceof Error ? err.message : String(err);
    return {
      exitCode,
      stdout,
      stderr,
      elapsedMs: performance.now() - t0,
      json: parsed.ok ? parsed.value : null,
      jsonError: parsed.error,
      spawnError,
    };
  }
}

export function runCommandAsync(
  cmd: CommandSpec,
  options: {
    readonly env?: Readonly<Record<string, string>>;
    readonly cwd?: string;
    readonly timeoutMs?: number;
  } = {},
): Promise<CommandRunResult> {
  return new Promise((resolvePromise) => {
    const t0 = performance.now();
    const child = spawn(cmd.bin, [...cmd.args], {
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
      ...(options.env !== undefined ? { env: options.env } : {}),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        try {
          child.kill();
        } catch {
          // Ignore kill races on already exited child.
        }
      }
    }, options.timeoutMs ?? 60_000);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (err) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolvePromise({
        exitCode: -1,
        stdout,
        stderr,
        elapsedMs: performance.now() - t0,
        json: null,
        jsonError: err.message,
        spawnError: err.message,
      });
    });

    child.on("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      const parsed = parseJsonStdout(stdout);
      resolvePromise({
        exitCode: typeof code === "number" ? code : -1,
        stdout,
        stderr,
        elapsedMs: performance.now() - t0,
        json: parsed.ok ? parsed.value : null,
        jsonError: parsed.error,
        spawnError: null,
      });
    });
  });
}
