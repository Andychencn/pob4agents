import fs from "node:fs";
import path from "node:path";
import { type ArchViolation, SKIP_DIR_NAMES, toPosixPath } from "./types.js";

const SCAN_ROOTS = ["packages", "apps", "tools"] as const;

const BINARY_OR_BUNDLE_SUFFIXES: readonly string[] = [
  ".json.gz",
  ".sqlite",
  ".db",
  ".ggpk",
  ".dat",
  ".datc64",
] as const;

const KNOWN_POE2_STATIC_DATA_BASENAMES: ReadonlySet<string> = new Set([
  "modsview_weights.json",
  "modsview_weights.json.gz",
  "poe2_craft_l10n.json",
  "poe2_craft_l10n.json.gz",
  "poe2_en_bases.json",
  "poe2_en_bases.json.gz",
  "rune_instill_catalog.json",
  "rune_instill_catalog.json.gz",
  "wegame_runes_gems.json",
  "wegame_runes_gems.json.gz",
  "mechanics_facts.json",
  "weights_overrides.json",
]);

const TEXT_SCAN_EXTENSIONS: ReadonlySet<string> = new Set([
  ".ts",
  ".mts",
  ".cts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".js",
  ".json",
  ".md",
  ".yml",
  ".yaml",
  ".txt",
]);

const CODE_SCAN_EXTENSIONS: ReadonlySet<string> = new Set([
  ".ts",
  ".mts",
  ".cts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".js",
]);

// Matches hardcoded Windows drive-letter paths and POSIX user home paths.
const LOCAL_PATH_RE =
  /(?<![A-Za-z0-9_\]])(?:[A-Za-z]:[/\\][A-Za-z0-9_.\u4e00-\u9fff]|(?<![A-Za-z0-9_.-])\/(?:Users|home)\/[A-Za-z0-9_.-]+\/)/;

export interface DiscoveredFile {
  readonly absPath: string;
  readonly relPosixPath: string;
  readonly isCode: boolean;
  readonly isText: boolean;
}

function isAllowedToolFixture(relPosixPath: string): boolean {
  return (
    relPosixPath.startsWith("tools/data-pipeline/fixtures/") ||
    relPosixPath.startsWith("tools/golden-parity/fixtures/")
  );
}

function isDuplicateStaticDataBundle(relPosixPath: string): string | null {
  const lower = relPosixPath.toLowerCase();
  const baseName = path.posix.basename(lower);

  for (const suffix of BINARY_OR_BUNDLE_SUFFIXES) {
    if (baseName.endsWith(suffix)) {
      return `Duplicate or embedded PoE2 static data bundle '${baseName}' is forbidden in TS workspaces.`;
    }
  }

  if (KNOWN_POE2_STATIC_DATA_BASENAMES.has(baseName)) {
    return `Duplicate PoE2 static data file '${baseName}' must stay in the Python SSOT directory.`;
  }

  if (!isAllowedToolFixture(relPosixPath)) {
    const parts = lower.split("/");
    const rootGroup = parts[0];
    if (
      (rootGroup === "packages" || rootGroup === "apps") &&
      parts.includes("data") &&
      baseName.endsWith(".json")
    ) {
      return `Runtime data JSON '${relPosixPath}' under '${rootGroup}/**/data/' duplicates PoE2 static data SSOT.`;
    }
  }

  return null;
}

export function scanWorkspaceTrees(repoRoot: string): {
  files: DiscoveredFile[];
  violations: ArchViolation[];
} {
  const files: DiscoveredFile[] = [];
  const violations: ArchViolation[] = [];

  function walkDir(dirPath: string): void {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (SKIP_DIR_NAMES.has(entry.name)) {
        continue;
      }
      const absPath = path.join(dirPath, entry.name);
      const relPosixPath = toPosixPath(path.relative(repoRoot, absPath));
      const stat = fs.lstatSync(absPath);

      if (stat.isSymbolicLink()) {
        violations.push({
          rule: "asset-ssot",
          file: relPosixPath,
          line: 1,
          message: "Symlinks are forbidden inside packages/, apps/, and tools/.",
          fix: "Remove the symlink and resolve shared PoE2 assets dynamically via @pob4agents/lua-bridge.",
        });
        continue;
      }

      if (stat.isDirectory()) {
        walkDir(absPath);
        continue;
      }

      if (!stat.isFile()) {
        continue;
      }

      const lowerName = entry.name.toLowerCase();
      if (lowerName.endsWith(".lua")) {
        violations.push({
          rule: "asset-ssot",
          file: relPosixPath,
          line: 1,
          message: "Duplicate '.lua' files are forbidden inside packages/, apps/, and tools/.",
          fix: "Keep Lua bridge scripts in python/pob2_cli/src/pob2_cli/lua/ (transition SSOT).",
        });
      }

      const bundleReason = isDuplicateStaticDataBundle(relPosixPath);
      if (bundleReason !== null) {
        violations.push({
          rule: "asset-ssot",
          file: relPosixPath,
          line: 1,
          message: bundleReason,
          fix: "Resolve PoE2 static data from python/pob2_cli/src/pob2_cli/data/ (transition SSOT).",
        });
      }

      const ext = path.extname(lowerName);
      files.push({
        absPath,
        relPosixPath,
        isCode: CODE_SCAN_EXTENSIONS.has(ext),
        isText: TEXT_SCAN_EXTENSIONS.has(ext),
      });
    }
  }

  for (const rootName of SCAN_ROOTS) {
    const absRoot = path.join(repoRoot, rootName);
    if (!fs.existsSync(absRoot)) {
      continue;
    }
    const stat = fs.lstatSync(absRoot);
    if (stat.isSymbolicLink()) {
      violations.push({
        rule: "asset-ssot",
        file: rootName,
        line: 1,
        message: `Top-level workspace directory '${rootName}' must not be a symlink.`,
        fix: "Replace the symlink with a real directory.",
      });
      continue;
    }
    if (stat.isDirectory()) {
      walkDir(absRoot);
    }
  }

  return { files, violations };
}

export function checkNoLocalPaths(relPosixPath: string, text: string): ArchViolation[] {
  const violations: ArchViolation[] = [];
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined) {
      continue;
    }
    const match = LOCAL_PATH_RE.exec(line);
    if (match !== null) {
      violations.push({
        rule: "no-local-paths",
        file: relPosixPath,
        line: i + 1,
        message: `Hardcoded local machine path detected: '${match[0]}...'`,
        fix: "Use repo-relative paths, environment variables, or os.tmpdir().",
      });
    }
  }

  return violations;
}
