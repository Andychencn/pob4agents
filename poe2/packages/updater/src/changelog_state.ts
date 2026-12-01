// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import {
  buildChangelogPayload,
  type ChangelogEntry,
  type ChangelogLang,
  compareSemver,
  formatChangelogText,
  normalizeChangelogLang,
  parseChangelog,
  parseSemverTuple,
} from "@pob4agents/core";
import { locatePoe2Assets } from "@pob4agents/lua-bridge";
import { resolveRuntimeDir } from "./constants.js";
import { atomicWriteText } from "./json_io.js";
import { currentLang } from "./locale_cfg.js";

export const CHANGELOG_SEEN_FILENAME = "changelog_seen.txt" as const;

const TRUTHY_ENV: ReadonlySet<string> = new Set(["1", "true", "yes", "on"]);

export interface ChangelogSuppressionContext {
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly isJson?: boolean | undefined;
  readonly isBackground?: boolean | undefined;
  readonly isQuiet?: boolean | undefined;
  readonly exitCode?: number | undefined;
}

export interface ConsumeStartupChangelogOptions extends ChangelogSuppressionContext {
  readonly currentVersion: string;
  readonly runtimeDir?: string | null | undefined;
  readonly lang?: string | undefined;
  readonly entries?: readonly ChangelogEntry[] | undefined;
  readonly changelogPath?: string | undefined;
  readonly assetsDir?: string | undefined;
}

export function isChangelogNoticeSuppressed(ctx: ChangelogSuppressionContext = {}): boolean {
  const env = ctx.env ?? process.env;
  const noNotice = (env.POB2_NO_CHANGELOG_NOTICE ?? "").trim().toLowerCase();
  if (TRUTHY_ENV.has(noNotice)) {
    return true;
  }
  if (ctx.isJson === true || ctx.isBackground === true || ctx.isQuiet === true) {
    return true;
  }
  if (ctx.exitCode !== undefined && ctx.exitCode !== 0) {
    return true;
  }
  return false;
}

export function changelogSeenPath(
  runtimeDir?: string | null | undefined,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
  return path.join(resolveRuntimeDir(runtimeDir, { env }), CHANGELOG_SEEN_FILENAME);
}

export function readChangelogSeen(
  runtimeDir?: string | null | undefined,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): string | null {
  const seenFile = changelogSeenPath(runtimeDir, env);
  if (!fs.existsSync(seenFile)) {
    return null;
  }
  try {
    const text = fs.readFileSync(seenFile, "utf8").trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

export function markChangelogSeen(
  version: string,
  runtimeDir?: string | null | undefined,
  env: Readonly<NodeJS.ProcessEnv> = process.env,
): string {
  const cleaned = version.trim().replace(/^(?:poe2-)?v/i, "");
  if (parseSemverTuple(cleaned) === null) {
    throw new Error(`Invalid release version for changelog watermark: '${version}'`);
  }
  const seenFile = changelogSeenPath(runtimeDir, env);
  atomicWriteText(seenFile, cleaned, { ensureTrailingNewline: true });
  return seenFile;
}

export function resolveBundledChangelogPath(
  options: {
    readonly changelogPath?: string | undefined;
    readonly assetsDir?: string | undefined;
    readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  } = {},
): string | null {
  if (options.changelogPath) {
    const explicit = path.resolve(options.changelogPath);
    return fs.existsSync(explicit) ? explicit : null;
  }
  try {
    const assets = locatePoe2Assets({
      assetsDir: options.assetsDir,
      env: options.env,
    });
    const candidate = path.join(assets.dataDir, "CHANGELOG.md");
    return fs.existsSync(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

export function loadBundledChangelog(
  options: {
    readonly changelogPath?: string | undefined;
    readonly assetsDir?: string | undefined;
    readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  } = {},
): readonly ChangelogEntry[] {
  const filePath = resolveBundledChangelogPath(options);
  if (filePath === null) {
    return [];
  }
  try {
    return parseChangelog(fs.readFileSync(filePath, "utf8"));
  } catch {
    return [];
  }
}

function markSeenBestEffort(
  version: string,
  runtimeDir: string | null | undefined,
  env: Readonly<NodeJS.ProcessEnv>,
): void {
  try {
    markChangelogSeen(version, runtimeDir, env);
  } catch {
    // Watermark failure must never break a successful CLI command.
  }
}

/**
 * Consume the once-only post-upgrade startup release note notice:
 * - Silent (neither outputs nor advances watermark) when `POB2_NO_CHANGELOG_NOTICE`,
 *   `--json`, background, quiet, or non-zero exit.
 * - Fresh install (missing `changelog_seen.txt`): seeds watermark and returns null.
 * - Same version or downgrade (`current <= seen`): fast-path null without reading CHANGELOG.md.
 * - Upgrade (`current > seen`): filters `(seen, current]` with `announcedOnly: true`,
 *   formats text BEFORE updating watermark, and returns text ONLY when >=1 `<!-- announce -->` entry matches.
 */
export function consumeStartupChangelogNotice(
  options: ConsumeStartupChangelogOptions,
): string | null {
  const env = options.env ?? process.env;
  if (isChangelogNoticeSuppressed(options)) {
    return null;
  }
  const normCur = options.currentVersion.trim().replace(/^(?:poe2-)?v/i, "");
  if (parseSemverTuple(normCur) === null) {
    return null;
  }

  const seenRaw = readChangelogSeen(options.runtimeDir, env);
  if (seenRaw === null) {
    markSeenBestEffort(normCur, options.runtimeDir, env);
    return null;
  }
  if (parseSemverTuple(seenRaw) === null) {
    markSeenBestEffort(normCur, options.runtimeDir, env);
    return null;
  }
  if (compareSemver(normCur, seenRaw) <= 0) {
    return null;
  }

  let entries: readonly ChangelogEntry[];
  if (options.entries !== undefined) {
    entries = options.entries;
  } else {
    const clPath = resolveBundledChangelogPath({
      changelogPath: options.changelogPath,
      assetsDir: options.assetsDir,
      env,
    });
    if (clPath === null) {
      return null;
    }
    entries = parseChangelog(fs.readFileSync(clPath, "utf8"));
  }

  const lang: ChangelogLang = normalizeChangelogLang(
    options.lang ?? currentLang(options.runtimeDir, env),
  );
  const payload = buildChangelogPayload({
    installed: normCur,
    entries,
    since: seenRaw,
    upTo: normCur,
    lang,
    announcedOnly: true,
    limit: 5,
  });
  const notice = payload.notes.length > 0 ? formatChangelogText(payload) : null;
  markSeenBestEffort(normCur, options.runtimeDir, env);
  return notice;
}
