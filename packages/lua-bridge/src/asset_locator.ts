import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { findUpDir, isRunningAsSea } from "./paths.js";

export const SSOT_RELATIVE_ASSET_ROOT = path.join("python", "pob2_cli", "src", "pob2_cli");
export const REQUIRED_LUA_ENTRY = "headless_runner.lua";
export const REQUIRED_DATA_FILES = ["mechanics_facts.json", "modsview_weights.json.gz"] as const;

export type AssetSource = "option" | "env" | "repo-ssot";

export interface LocateAssetsOptions {
  readonly assetsDir?: string | undefined;
  readonly luaDir?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly startDir?: string | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
}

export interface Poe2AssetLocations {
  readonly assetsRoot: string;
  readonly luaDir: string;
  readonly dataDir: string;
  readonly headlessRunnerPath: string;
  readonly mechanicsFactsPath: string;
  readonly weightsPath: string;
  readonly source: AssetSource;
}

function getModuleAnchorDir(): string | undefined {
  if (isRunningAsSea()) {
    return path.dirname(process.execPath);
  }
  try {
    return path.dirname(fileURLToPath(import.meta.url));
  } catch {
    return undefined;
  }
}

function validateAssetDirs(
  assetsRoot: string,
  luaDir: string,
  dataDir: string,
  source: AssetSource,
): Poe2AssetLocations {
  const headlessRunnerPath = path.join(luaDir, REQUIRED_LUA_ENTRY);
  const mechanicsFactsPath = path.join(dataDir, REQUIRED_DATA_FILES[0]);
  const weightsPath = path.join(dataDir, REQUIRED_DATA_FILES[1]);

  const missing: string[] = [];
  if (!fs.existsSync(headlessRunnerPath)) {
    missing.push(headlessRunnerPath);
  }
  if (!fs.existsSync(mechanicsFactsPath)) {
    missing.push(mechanicsFactsPath);
  }
  if (!fs.existsSync(weightsPath)) {
    missing.push(weightsPath);
  }
  if (missing.length > 0) {
    throw new AppError(
      "POE2-ASSET-NOT-FOUND",
      "AssetMissing",
      `Required PoE2 SSOT asset files not found: ${missing.join(", ")}`,
      {
        exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
        hint: "Set POB2_ASSETS_DIR to a directory containing lua/ and data/, or run from the monorepo checkout.",
        details: { assetsRoot, luaDir, dataDir, missing, source },
      },
    );
  }

  return {
    assetsRoot,
    luaDir,
    dataDir,
    headlessRunnerPath,
    mechanicsFactsPath,
    weightsPath,
    source,
  };
}

export function locatePoe2Assets(options: LocateAssetsOptions = {}): Poe2AssetLocations {
  const env = options.env ?? process.env;

  const optAssets = options.assetsDir?.trim();
  const optLua = options.luaDir?.trim();
  const optData = options.dataDir?.trim();
  if (optAssets || (optLua && optData)) {
    const assetsRoot = path.resolve(optAssets ?? path.dirname(optLua ?? ""));
    const luaDir = path.resolve(optLua ?? path.join(assetsRoot, "lua"));
    const dataDir = path.resolve(optData ?? path.join(assetsRoot, "data"));
    return validateAssetDirs(assetsRoot, luaDir, dataDir, "option");
  }

  const envAssets = env.POB2_ASSETS_DIR?.trim();
  const envLua = env.POB2_LUA_DIR?.trim();
  const envData = env.POB2_DATA_DIR?.trim();
  if (envAssets || (envLua && envData)) {
    const assetsRoot = path.resolve(envAssets ?? path.dirname(envLua ?? ""));
    const luaDir = path.resolve(envLua ?? path.join(assetsRoot, "lua"));
    const dataDir = path.resolve(envData ?? path.join(assetsRoot, "data"));
    return validateAssetDirs(assetsRoot, luaDir, dataDir, "env");
  }

  const anchors: string[] = [];
  if (options.startDir) {
    anchors.push(path.resolve(options.startDir));
  }
  const moduleAnchor = getModuleAnchorDir();
  if (moduleAnchor) {
    anchors.push(moduleAnchor);
  }

  const markerRel = path.join(SSOT_RELATIVE_ASSET_ROOT, "lua", REQUIRED_LUA_ENTRY);
  const repoRoot = findUpDir(markerRel, anchors);
  if (!repoRoot) {
    throw new AppError(
      "POE2-ASSET-NOT-FOUND",
      "AssetMissing",
      `Could not locate PoE2 SSOT assets (${SSOT_RELATIVE_ASSET_ROOT}/{lua,data}) from current directory.`,
      {
        exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
        hint: "Set POB2_ASSETS_DIR to the directory containing PoE2 lua/ and data/ assets.",
      },
    );
  }

  const assetsRoot = path.join(repoRoot, SSOT_RELATIVE_ASSET_ROOT);
  const luaDir = path.resolve(optLua ?? envLua ?? path.join(assetsRoot, "lua"));
  const dataDir = path.resolve(optData ?? envData ?? path.join(assetsRoot, "data"));
  return validateAssetDirs(assetsRoot, luaDir, dataDir, "repo-ssot");
}
