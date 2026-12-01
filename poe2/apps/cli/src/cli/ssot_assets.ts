// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { findUpDir, isRunningAsSea, locatePoe2Assets } from "@pob4agents/lua-bridge";
import { ERROR_CODES, type ErrorCode } from "@pob4agents/schema";

export const REQUIRED_SSOT_LUA_FILES = ["headless_runner.lua"] as const;

export const REQUIRED_SSOT_DATA_FILES = [
  "mechanics_facts.json",
  "modsview_weights.json.gz",
  "rune_instill_catalog.json.gz",
  "poe2_en_bases.json.gz",
  "poe2_craft_l10n.json.gz",
] as const;

export const REQUIRED_SSOT_TRADE2_META_FILES = [
  "intl_leagues.json",
  "intl_items.json",
  "intl_stats.json",
  "tw_leagues.json",
  "tw_items.json",
  "tw_stats.json",
  "cn_leagues.json",
  "cn_items.json",
  "cn_stats.json",
] as const;

export const REQUIRED_SSOT_WORKLOAD_BUILD_FILES = [
  path.join("workloads", "relic_pool_45.json"),
  path.join("builds", "waystone_bricks.json"),
] as const;

export interface SsotDiscoveryOptions {
  readonly assetsDir?: string | undefined;
  readonly metaDir?: string | undefined;
  readonly bricksPath?: string | undefined;
  readonly poolPath?: string | undefined;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly execPath?: string | undefined;
  readonly forcePackagedCheck?: boolean | undefined;
}

export interface SsotGroupHealth {
  readonly ready: boolean;
  readonly path: string | null;
  readonly missing: readonly string[];
}

export interface PackagedAssetsHealthReport {
  readonly ssotAssetsReady: boolean;
  readonly packagedMode: boolean;
  readonly ssotRoot: string | null;
  readonly groups: {
    readonly lua: SsotGroupHealth;
    readonly data: SsotGroupHealth;
    readonly trade2Meta: SsotGroupHealth;
    readonly workloadsAndBuilds: SsotGroupHealth;
  };
  readonly missing: readonly string[];
}

/**
 * Resolve a schema ErrorCode dynamically from `ERROR_CODES` without unsafe `as` casts.
 * Compiles cleanly before new error codes land in `@pob4agents/schema` and emits them
 * automatically as soon as they are present in `ERROR_CODES`.
 */
export function resolveSchemaErrorCode(preferred: string, fallback: ErrorCode): ErrorCode {
  for (const code of ERROR_CODES) {
    const candidate: string = code;
    if (candidate === preferred) {
      return code;
    }
  }
  return fallback;
}

function isDir(dirPath: string): boolean {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function getModuleAnchorDir(): string | undefined {
  if (isRunningAsSea()) {
    return path.dirname(process.execPath);
  }
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return undefined;
  }
}

export function getPackagedSsotCandidateDirs(
  execPath: string = process.execPath,
): readonly string[] {
  const execDir = path.dirname(path.resolve(execPath));
  return [path.join(execDir, "assets", "ssot"), path.resolve(execDir, "..", "assets", "ssot")];
}

export function hasCoreSsotAssets(rootDir: string): boolean {
  return (
    isFile(path.join(rootDir, "lua", "headless_runner.lua")) &&
    isFile(path.join(rootDir, "data", "mechanics_facts.json")) &&
    isFile(path.join(rootDir, "data", "modsview_weights.json.gz"))
  );
}

export function resolvePackagedSsotRoot(execPath: string = process.execPath): string | undefined {
  for (const cand of getPackagedSsotCandidateDirs(execPath)) {
    if (hasCoreSsotAssets(cand)) {
      return cand;
    }
  }
  return undefined;
}

export function resolveExistingPackagedSsotDir(
  execPath: string = process.execPath,
): string | undefined {
  for (const cand of getPackagedSsotCandidateDirs(execPath)) {
    if (isDir(cand)) {
      return cand;
    }
  }
  return undefined;
}

/**
 * Resolve the effective `assetsDir` to pass into `@pob4agents/lua-bridge` & `@pob4agents/importers`.
 * Precedence: explicit option -> explicit env (`POB2_ASSETS_DIR` / `POB2_LUA_DIR`+`POB2_DATA_DIR`)
 * -> packaged `<execDir>/assets/ssot` & `../assets/ssot` -> `undefined` (monorepo fallback).
 */
export function resolveEffectiveAssetsDir(options: SsotDiscoveryOptions = {}): string | undefined {
  const explicitOpt = options.assetsDir?.trim();
  if (explicitOpt !== undefined && explicitOpt.length > 0) {
    return path.resolve(options.cwd ?? process.cwd(), explicitOpt);
  }
  const env = options.env ?? process.env;
  const envAssets = env.POB2_ASSETS_DIR?.trim();
  if (envAssets !== undefined && envAssets.length > 0) {
    return path.resolve(envAssets);
  }
  const envLua = env.POB2_LUA_DIR?.trim();
  const envData = env.POB2_DATA_DIR?.trim();
  if (envLua !== undefined && envLua.length > 0 && envData !== undefined && envData.length > 0) {
    return undefined;
  }
  return resolvePackagedSsotRoot(options.execPath);
}

export function resolvePackagedTrade2MetaDir(
  options: SsotDiscoveryOptions = {},
): string | undefined {
  const env = options.env ?? process.env;
  const explicitAssets = options.assetsDir?.trim() || env.POB2_ASSETS_DIR?.trim();
  const candidates: string[] = [];
  if (explicitAssets !== undefined && explicitAssets.length > 0) {
    candidates.push(path.join(path.resolve(explicitAssets), "trade2_meta"));
  }
  for (const ssotDir of getPackagedSsotCandidateDirs(options.execPath)) {
    candidates.push(path.join(ssotDir, "trade2_meta"));
  }
  for (const cand of candidates) {
    if (isFile(path.join(cand, "intl_stats.json"))) {
      return cand;
    }
  }
  return undefined;
}

export function resolvePackagedWaystoneBricksPath(
  options: SsotDiscoveryOptions = {},
): string | undefined {
  const env = options.env ?? process.env;
  const explicitAssets = options.assetsDir?.trim() || env.POB2_ASSETS_DIR?.trim();
  const candidates: string[] = [];
  if (explicitAssets !== undefined && explicitAssets.length > 0) {
    candidates.push(path.join(path.resolve(explicitAssets), "builds", "waystone_bricks.json"));
  }
  for (const ssotDir of getPackagedSsotCandidateDirs(options.execPath)) {
    candidates.push(path.join(ssotDir, "builds", "waystone_bricks.json"));
  }
  for (const cand of candidates) {
    if (isFile(cand)) {
      return cand;
    }
  }
  return undefined;
}

export function resolvePackagedRelicPoolPath(
  options: SsotDiscoveryOptions = {},
): string | undefined {
  const env = options.env ?? process.env;
  const explicitAssets = options.assetsDir?.trim() || env.POB2_ASSETS_DIR?.trim();
  const candidates: string[] = [];
  if (explicitAssets !== undefined && explicitAssets.length > 0) {
    candidates.push(path.join(path.resolve(explicitAssets), "workloads", "relic_pool_45.json"));
  }
  for (const ssotDir of getPackagedSsotCandidateDirs(options.execPath)) {
    candidates.push(path.join(ssotDir, "workloads", "relic_pool_45.json"));
  }
  for (const cand of candidates) {
    if (isFile(cand)) {
      return cand;
    }
  }
  return undefined;
}

function checkMissingInDir(
  dir: string | null,
  relFiles: readonly string[],
  prefix: string,
): string[] {
  if (dir === null) {
    return relFiles.map((f) => `${prefix}/${f}`);
  }
  const missing: string[] = [];
  for (const rel of relFiles) {
    if (!isFile(path.join(dir, rel))) {
      missing.push(`${prefix}/${rel}`);
    }
  }
  return missing;
}

function findRepoAnchorDirs(cwd?: string | undefined): string[] {
  const anchors: string[] = [];
  if (cwd !== undefined && cwd.trim().length > 0) {
    anchors.push(path.resolve(cwd));
  }
  const modAnchor = getModuleAnchorDir();
  if (modAnchor !== undefined) {
    anchors.push(modAnchor);
  }
  return anchors;
}

function checkPackagedRootHealth(
  ssotRoot: string,
  options: SsotDiscoveryOptions,
): PackagedAssetsHealthReport {
  const env = options.env ?? process.env;
  const explicitAssets = options.assetsDir?.trim() || env.POB2_ASSETS_DIR?.trim();
  const effRoot =
    explicitAssets !== undefined && explicitAssets.length > 0
      ? path.resolve(options.cwd ?? process.cwd(), explicitAssets)
      : ssotRoot;

  const luaDir = path.join(effRoot, "lua");
  const dataDir = path.join(effRoot, "data");
  const explicitMeta = options.metaDir?.trim() || env.POB2_META_FIXTURE_DIR?.trim();
  const metaDir =
    explicitMeta !== undefined && explicitMeta.length > 0
      ? path.resolve(options.cwd ?? process.cwd(), explicitMeta)
      : path.join(effRoot, "trade2_meta");

  const luaMissing = checkMissingInDir(luaDir, REQUIRED_SSOT_LUA_FILES, "lua");
  const dataMissing = checkMissingInDir(dataDir, REQUIRED_SSOT_DATA_FILES, "data");
  const metaMissing = checkMissingInDir(metaDir, REQUIRED_SSOT_TRADE2_META_FILES, "trade2_meta");

  const wbMissing: string[] = [];
  const relicPath =
    options.poolPath !== undefined && options.poolPath.trim().length > 0
      ? path.resolve(options.cwd ?? process.cwd(), options.poolPath)
      : path.join(effRoot, "workloads", "relic_pool_45.json");
  if (!isFile(relicPath)) {
    wbMissing.push("workloads/relic_pool_45.json");
  }
  const explicitBricks = options.bricksPath?.trim() || env.POB2_WAYSTONE_BRICKS_PATH?.trim();
  const bricksPath =
    explicitBricks !== undefined && explicitBricks.length > 0
      ? path.resolve(options.cwd ?? process.cwd(), explicitBricks)
      : path.join(effRoot, "builds", "waystone_bricks.json");
  if (!isFile(bricksPath)) {
    wbMissing.push("builds/waystone_bricks.json");
  }

  const missing = [...luaMissing, ...dataMissing, ...metaMissing, ...wbMissing];
  return {
    ssotAssetsReady: missing.length === 0,
    packagedMode: true,
    ssotRoot: effRoot,
    groups: {
      lua: {
        ready: luaMissing.length === 0,
        path: isDir(luaDir) ? luaDir : null,
        missing: luaMissing,
      },
      data: {
        ready: dataMissing.length === 0,
        path: isDir(dataDir) ? dataDir : null,
        missing: dataMissing,
      },
      trade2Meta: {
        ready: metaMissing.length === 0,
        path: isDir(metaDir) ? metaDir : null,
        missing: metaMissing,
      },
      workloadsAndBuilds: {
        ready: wbMissing.length === 0,
        path: isDir(effRoot) ? effRoot : null,
        missing: wbMissing,
      },
    },
    missing,
  };
}

export function checkPackagedAssetsHealth(
  options: SsotDiscoveryOptions = {},
): PackagedAssetsHealthReport {
  const existingPackagedDir = resolveExistingPackagedSsotDir(options.execPath);
  const packagedMode =
    options.forcePackagedCheck === true || isRunningAsSea() || existingPackagedDir !== undefined;

  if (packagedMode) {
    const defaultCandidate =
      existingPackagedDir ??
      getPackagedSsotCandidateDirs(options.execPath)[0] ??
      path.join(path.dirname(path.resolve(options.execPath ?? process.execPath)), "assets", "ssot");
    return checkPackagedRootHealth(defaultCandidate, options);
  }

  // Non-SEA dev/test environment: verify all 4 SSOT asset groups via standard resolution.
  const env = options.env ?? process.env;
  const anchors = findRepoAnchorDirs(options.cwd);

  let luaDir: string | null = null;
  let dataDir: string | null = null;
  let assetsRoot: string | null = null;
  try {
    const located = locatePoe2Assets({
      assetsDir: resolveEffectiveAssetsDir(options),
      startDir: options.cwd,
      env,
    });
    luaDir = located.luaDir;
    dataDir = located.dataDir;
    assetsRoot = located.assetsRoot;
  } catch {
    luaDir = null;
    dataDir = null;
  }

  const explicitMeta = options.metaDir?.trim() || env.POB2_META_FIXTURE_DIR?.trim();
  let metaDir: string | null = null;
  if (explicitMeta !== undefined && explicitMeta.length > 0) {
    metaDir = path.resolve(options.cwd ?? process.cwd(), explicitMeta);
  } else {
    const repoRoot = findUpDir(
      path.join("tools", "data-pipeline", "fixtures", "trade2_meta", "intl_stats.json"),
      anchors,
    );
    if (repoRoot !== undefined) {
      metaDir = path.join(repoRoot, "tools", "data-pipeline", "fixtures", "trade2_meta");
    }
  }

  const explicitBricks = options.bricksPath?.trim() || env.POB2_WAYSTONE_BRICKS_PATH?.trim();
  let bricksFile: string | null = null;
  if (explicitBricks !== undefined && explicitBricks.length > 0) {
    bricksFile = path.resolve(options.cwd ?? process.cwd(), explicitBricks);
  } else {
    const marker = path.join(
      "tools",
      "golden-parity",
      "fixtures",
      "builds",
      "waystone_bricks.json",
    );
    const repoRoot = findUpDir(marker, anchors);
    if (repoRoot !== undefined) {
      bricksFile = path.join(repoRoot, marker);
    }
  }

  let relicFile: string | null = null;
  if (options.poolPath !== undefined && options.poolPath.trim().length > 0) {
    relicFile = path.resolve(options.cwd ?? process.cwd(), options.poolPath);
  } else {
    const marker = path.join(
      "tools",
      "golden-parity",
      "fixtures",
      "workloads",
      "relic_pool_45.json",
    );
    const repoRoot = findUpDir(marker, anchors);
    if (repoRoot !== undefined) {
      relicFile = path.join(repoRoot, marker);
    }
  }

  const luaMissing = checkMissingInDir(luaDir, REQUIRED_SSOT_LUA_FILES, "lua");
  const dataMissing = checkMissingInDir(dataDir, REQUIRED_SSOT_DATA_FILES, "data");
  const metaMissing = checkMissingInDir(metaDir, REQUIRED_SSOT_TRADE2_META_FILES, "trade2_meta");
  const wbMissing: string[] = [];
  if (relicFile === null || !isFile(relicFile)) {
    wbMissing.push("workloads/relic_pool_45.json");
  }
  if (bricksFile === null || !isFile(bricksFile)) {
    wbMissing.push("builds/waystone_bricks.json");
  }

  const missing = [...luaMissing, ...dataMissing, ...metaMissing, ...wbMissing];
  return {
    ssotAssetsReady: missing.length === 0,
    packagedMode: false,
    ssotRoot: assetsRoot,
    groups: {
      lua: { ready: luaMissing.length === 0, path: luaDir, missing: luaMissing },
      data: { ready: dataMissing.length === 0, path: dataDir, missing: dataMissing },
      trade2Meta: { ready: metaMissing.length === 0, path: metaDir, missing: metaMissing },
      workloadsAndBuilds: {
        ready: wbMissing.length === 0,
        path: bricksFile !== null ? path.dirname(bricksFile) : null,
        missing: wbMissing,
      },
    },
    missing,
  };
}

/**
 * Fail fast if packaged `assets/ssot` is incomplete/corrupted.
 * In non-packaged dev/test environments, returns the full health report without failing minimal sandboxes.
 */
export function assertPackagedAssetsHealth(
  options: SsotDiscoveryOptions = {},
): PackagedAssetsHealthReport {
  const report = checkPackagedAssetsHealth(options);
  if (report.packagedMode && !report.ssotAssetsReady) {
    throw new AppError(
      "POE2-ASSET-NOT-FOUND",
      "AssetMissing",
      `Packaged PoE2 SSOT assets are incomplete or corrupted (missing ${report.missing.length} file(s): ${report.missing.slice(0, 6).join(", ")}).`,
      {
        exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
        hint: "Re-extract the complete pob2 release archive (including the sibling 'assets/ssot/' directory), or set POB2_ASSETS_DIR and POB2_META_FIXTURE_DIR.",
        details: {
          ssotAssetsReady: false,
          packagedMode: report.packagedMode,
          ssotRoot: report.ssotRoot,
          missing: report.missing,
        },
      },
    );
  }
  return report;
}
