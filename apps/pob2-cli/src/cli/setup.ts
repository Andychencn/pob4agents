import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getAsset, getAssetKeys, isSea } from "node:sea";
import { AppError, EXIT_CODES, GAME_ID } from "@pob4agents/core";
import { findUpDir, isRunningAsSea } from "@pob4agents/lua-bridge";
import { parseSubFlags } from "./args.js";
import { emitCommandOutput } from "./output.js";
import type { CliCommandContext } from "./types.js";

export const SKILL_ASSET_PREFIX = "skills/pob2/";

export interface SkillAssetEntry {
  readonly relPath: string;
  readonly content: string;
}

export interface LoadedSkillBundle {
  readonly source: "sea-embedded" | "sea-staged" | "repo-ssot" | "override";
  readonly files: readonly SkillAssetEntry[];
}

export interface SetupTargetReport {
  readonly scope: "workspace" | "global";
  readonly dir: string;
  readonly filesWritten: readonly string[];
  readonly status: "deployed";
}

export interface SetupCommandPayload {
  readonly ok: true;
  readonly game: "poe2";
  readonly source: LoadedSkillBundle["source"];
  readonly workspaceDir: string | null;
  readonly homeDir: string | null;
  readonly files: readonly string[];
  readonly targets: readonly SetupTargetReport[];
}

function walkSkillDir(rootDir: string): SkillAssetEntry[] {
  const entries: SkillAssetEntry[] = [];

  function walk(dir: string, relBase: string): void {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const full = path.join(dir, item.name);
      const rel = relBase.length > 0 ? `${relBase}/${item.name}` : item.name;
      if (item.isDirectory()) {
        walk(full, rel);
      } else if (item.isFile() && item.name.toLowerCase().endsWith(".md")) {
        entries.push({
          relPath: rel,
          content: fs.readFileSync(full, "utf8"),
        });
      }
    }
  }

  walk(rootDir, "");
  return entries;
}

function tryLoadFromSeaAssets(): LoadedSkillBundle | null {
  try {
    if (!isSea()) {
      return null;
    }
    const keys = getAssetKeys()
      .filter((k) => k.startsWith(SKILL_ASSET_PREFIX) && k.endsWith(".md"))
      .sort();
    if (keys.length === 0) {
      return null;
    }
    const files: SkillAssetEntry[] = keys.map((key) => ({
      relPath: key.slice(SKILL_ASSET_PREFIX.length),
      content: getAsset(key, "utf8"),
    }));
    return { source: "sea-embedded", files };
  } catch {
    return null;
  }
}

export function loadBundledSkillAssets(options?: {
  readonly sourceDir?: string | undefined;
  readonly cwd?: string | undefined;
}): LoadedSkillBundle {
  if (options?.sourceDir !== undefined) {
    const abs = path.resolve(options.sourceDir);
    if (!fs.existsSync(path.join(abs, "SKILL.md"))) {
      throw new AppError(
        "POE2-ASSET-NOT-FOUND",
        "AssetMissing",
        `Skill source directory does not contain SKILL.md: ${abs}`,
        { exitCode: EXIT_CODES.ENGINE_UNAVAILABLE },
      );
    }
    return { source: "override", files: walkSkillDir(abs) };
  }

  const fromSea = tryLoadFromSeaAssets();
  if (fromSea !== null) {
    return fromSea;
  }

  if (isRunningAsSea()) {
    const stagedDir = path.join(path.dirname(process.execPath), "assets", "skills", "pob2");
    if (fs.existsSync(path.join(stagedDir, "SKILL.md"))) {
      return { source: "sea-staged", files: walkSkillDir(stagedDir) };
    }
  }

  const extraAnchors: string[] = [];
  if (options?.cwd !== undefined) {
    extraAnchors.push(path.resolve(options.cwd));
  }
  const repoRoot = findUpDir(path.join("skills", "pob2", "SKILL.md"), extraAnchors);
  if (repoRoot !== undefined) {
    const ssotDir = path.join(repoRoot, "skills", "pob2");
    return { source: "repo-ssot", files: walkSkillDir(ssotDir) };
  }

  throw new AppError(
    "POE2-ASSET-NOT-FOUND",
    "AssetMissing",
    "Could not locate bundled PoE2 skills/pob2/SKILL.md assets.",
    {
      exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
      hint: "Run from the monorepo checkout or from a packaged pob2 SEA binary.",
    },
  );
}

export interface DeploySkillsOptions {
  readonly workspaceDir?: string | undefined;
  readonly homeDir?: string | undefined;
  readonly globalOnly?: boolean | undefined;
  readonly workspaceOnly?: boolean | undefined;
  readonly sourceDir?: string | undefined;
  readonly cwd?: string | undefined;
}

export function deployBundledSkills(options: DeploySkillsOptions = {}): SetupCommandPayload {
  const globalOnly = options.globalOnly === true;
  const workspaceOnly = options.workspaceOnly === true;
  if (globalOnly && workspaceOnly) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Cannot combine '--global-only' and '--workspace-only'.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const bundle = loadBundledSkillAssets({
    sourceDir: options.sourceDir,
    cwd: options.cwd ?? options.workspaceDir,
  });

  const resolvedWorkspace = globalOnly
    ? null
    : path.resolve(options.workspaceDir ?? options.cwd ?? process.cwd());
  const resolvedHome = workspaceOnly ? null : path.resolve(options.homeDir ?? os.homedir());

  const targetSpecs: Array<{ readonly scope: "workspace" | "global"; readonly dir: string }> = [];
  if (resolvedWorkspace !== null) {
    targetSpecs.push(
      { scope: "workspace", dir: path.join(resolvedWorkspace, ".dsh", "skills", "pob2") },
      { scope: "workspace", dir: path.join(resolvedWorkspace, ".agents", "skills", "pob2") },
    );
  }
  if (resolvedHome !== null) {
    targetSpecs.push(
      { scope: "global", dir: path.join(resolvedHome, ".dsh", "skills", "pob2") },
      { scope: "global", dir: path.join(resolvedHome, ".agents", "skills", "pob2") },
    );
  }

  const targets: SetupTargetReport[] = [];
  for (const spec of targetSpecs) {
    const written: string[] = [];
    for (const file of bundle.files) {
      const destPath = path.join(spec.dir, ...file.relPath.split("/"));
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, file.content, "utf8");
      written.push(file.relPath);
    }
    targets.push({
      scope: spec.scope,
      dir: spec.dir,
      filesWritten: written,
      status: "deployed",
    });
  }

  return {
    ok: true,
    game: GAME_ID,
    source: bundle.source,
    workspaceDir: resolvedWorkspace,
    homeDir: resolvedHome,
    files: bundle.files.map((f) => f.relPath),
    targets,
  };
}

export function formatSetupMarkdown(payload: SetupCommandPayload): string {
  const lines: string[] = [
    `### PoE2 Skill Setup Complete (source: ${payload.source})`,
    `- Files deployed (${payload.files.length}): ${payload.files.join(", ")}`,
  ];
  for (const target of payload.targets) {
    lines.push(`- [${target.scope}] ${target.dir}`);
  }
  return lines.join("\n");
}

export function handleSetupCommand(ctx: CliCommandContext): number {
  const parsed = parseSubFlags(
    ctx.subArgs,
    {
      booleans: ["--global-only", "--workspace-only"],
      strings: ["--workspace"],
    },
    "setup",
  );
  if (parsed.positionals.length > 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Unexpected positional argument(s) for 'setup': ${parsed.positionals.join(" ")}`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const payload = deployBundledSkills({
    workspaceDir: parsed.strings.get("--workspace"),
    homeDir: ctx.options.homeDir,
    globalOnly: parsed.booleans.get("--global-only") === true,
    workspaceOnly: parsed.booleans.get("--workspace-only") === true,
    sourceDir: ctx.options.skillsSourceDir,
    cwd: ctx.cwd,
  });

  return emitCommandOutput(
    ctx,
    {
      source: payload.source,
      workspaceDir: payload.workspaceDir,
      homeDir: payload.homeDir,
      files: payload.files,
      targets: payload.targets,
    },
    formatSetupMarkdown(payload),
  );
}
