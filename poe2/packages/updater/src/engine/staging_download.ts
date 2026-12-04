// SPDX-License-Identifier: GPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { EXIT_CODES } from "@pob4agents/core";
import { LARGE_DOWNLOAD_IDLE_TIMEOUT_MS, resolveDownloadConcurrency } from "../constants.js";
import { UpdateAppError } from "../errors.js";
import {
  AdaptiveConcurrencyLimiter,
  fetchWithRetry,
  type SleepFn,
} from "../net/download_throttle.js";
import type { HttpFetcher } from "../net/releases.js";
import {
  buildManifestFileUrl,
  type ManifestFileEntry,
  type PobManifest,
  verifyPobSha1,
} from "./manifest.js";

export interface DownloadStagingOptions {
  readonly fetcher: HttpFetcher;
  readonly mirror?: string | null | undefined;
  readonly skipRawMirror?: boolean | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly concurrency?: number | undefined;
  readonly limiter?: AdaptiveConcurrencyLimiter | undefined;
  readonly idleTimeoutMs?: number | undefined;
  readonly maxAttempts?: number | undefined;
  readonly baseBackoffMs?: number | undefined;
  readonly maxBackoffMs?: number | undefined;
  readonly maxRetryAfterMs?: number | undefined;
  readonly sleep?: SleepFn | undefined;
  readonly random?: (() => number) | undefined;
  readonly now?: (() => number) | undefined;
}

function normalizePathKey(absPath: string, platform: NodeJS.Platform): string {
  return platform === "win32" ? absPath.toLowerCase() : absPath;
}

function resolveSafeStagingPath(rootDir: string, localRel: string): string {
  const norm = localRel.replaceAll("\\", "/");
  if (norm.length === 0 || norm.startsWith("/") || /^[A-Za-z]:/.test(norm)) {
    throw new UpdateAppError("POE2-UPDATE-ERROR", `Unsafe staging path: '${localRel}'.`, {
      exitCode: EXIT_CODES.INVALID_ARGS,
    });
  }
  const parts = norm.split("/").filter((seg) => seg.length > 0);
  if (parts.length === 0 || parts.some((seg) => seg === ".." || seg === ".")) {
    throw new UpdateAppError("POE2-UPDATE-ERROR", `Unsafe staging path: '${localRel}'.`, {
      exitCode: EXIT_CODES.INVALID_ARGS,
    });
  }
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, ...parts);
  const relFromRoot = path.relative(resolvedRoot, resolvedTarget);
  if (relFromRoot.startsWith("..") || path.isAbsolute(relFromRoot)) {
    throw new UpdateAppError("POE2-UPDATE-ERROR", `Unsafe staging path: '${localRel}'.`, {
      exitCode: EXIT_CODES.INVALID_ARGS,
    });
  }
  return resolvedTarget;
}

/**
 * Prepare `.staging` for resumable download: preserve `PoE2/` so SHA-1-valid
 * engine files are reused across retries, while removing stale `_extract/` and
 * any stray top-level orphan files/symlinks left by interrupted runs.
 */
export function prepareResumableStagingDir(stagingDir: string): void {
  const resolved = path.resolve(stagingDir);
  fs.mkdirSync(resolved, { recursive: true });
  for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
    if (entry.name === "PoE2" && entry.isDirectory()) {
      continue;
    }
    fs.rmSync(path.join(resolved, entry.name), { recursive: true, force: true });
  }
}

/**
 * Delete files, symlinks, and empty directories under `poe2StagingDir` that are
 * not part of the current manifest target set.
 */
function pruneStagingOrphans(
  poe2StagingDir: string,
  expectedPathKeys: ReadonlySet<string>,
  platform: NodeJS.Platform,
): void {
  if (!fs.existsSync(poe2StagingDir)) {
    return;
  }
  const walk = (dir: string, isRoot: boolean): void => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        fs.rmSync(full, { force: true });
        continue;
      }
      if (entry.isDirectory()) {
        walk(full, false);
        continue;
      }
      const key = normalizePathKey(path.resolve(full), platform);
      if (!expectedPathKeys.has(key)) {
        fs.rmSync(full, { force: true });
      }
    }
    if (!isRoot) {
      const remaining = fs.readdirSync(dir);
      if (remaining.length === 0) {
        fs.rmdirSync(dir);
      }
    }
  };
  walk(poe2StagingDir, true);
}

function tryReuseStagedFile(outPath: string, expectedSha1: string): boolean {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(outPath);
  } catch {
    return false;
  }
  if (!stat.isFile()) {
    fs.rmSync(outPath, { recursive: true, force: true });
    return false;
  }
  try {
    const existing = fs.readFileSync(outPath);
    if (verifyPobSha1(existing, expectedSha1)) {
      return true;
    }
  } catch {
    // Fall through to remove corrupt/unreadable file and re-download.
  }
  fs.rmSync(outPath, { force: true });
  return false;
}

function writeStagedFileAtomically(outPath: string, body: Uint8Array, nonce: number): void {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.${process.pid}.${nonce}.part`;
  try {
    fs.writeFileSync(tmpPath, body);
    fs.renameSync(tmpPath, outPath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw err;
  }
}

export async function downloadManifestEntriesToStaging(
  manifest: PobManifest,
  entries: readonly ManifestFileEntry[],
  stagingDir: string,
  options: DownloadStagingOptions,
): Promise<Map<string, string>> {
  const staged = new Map<string, string>();
  const platform = options.platform ?? process.platform;
  const poe2StagingDir = path.join(path.resolve(stagingDir), "PoE2");
  fs.mkdirSync(poe2StagingDir, { recursive: true });

  const resolvedTargets: Array<{
    readonly entry: ManifestFileEntry;
    readonly rel: string;
    readonly outPath: string;
  }> = [];
  const expectedPathKeys = new Set<string>();
  for (const entry of entries) {
    const outPath = resolveSafeStagingPath(poe2StagingDir, entry.localRel);
    const rel = path.posix.join("PoE2", entry.localRel.replaceAll("\\", "/"));
    expectedPathKeys.add(normalizePathKey(outPath, platform));
    resolvedTargets.push({ entry, rel, outPath });
  }

  pruneStagingOrphans(poe2StagingDir, expectedPathKeys, platform);

  const pending: typeof resolvedTargets = [];
  for (const item of resolvedTargets) {
    if (tryReuseStagedFile(item.outPath, item.entry.sha1)) {
      staged.set(item.rel, item.outPath);
    } else {
      pending.push(item);
    }
  }

  if (pending.length === 0) {
    return staged;
  }

  const initialConcurrency = resolveDownloadConcurrency(options.concurrency, options.env);
  const limiter =
    options.limiter ??
    new AdaptiveConcurrencyLimiter(initialConcurrency, {
      sleep: options.sleep,
      now: options.now,
    });
  const idleTimeoutMs = options.idleTimeoutMs ?? LARGE_DOWNLOAD_IDLE_TIMEOUT_MS;
  const maxWorkers = Math.max(1, Math.min(initialConcurrency, pending.length));
  let nextIdx = 0;
  let writeNonce = 0;

  const downloadOne = async (
    item: (typeof pending)[number],
  ): Promise<readonly [string, string]> => {
    const url = buildManifestFileUrl(manifest, item.entry, {
      mirror: options.mirror,
      skipRawMirror: options.skipRawMirror,
      env: options.env,
    });
    const resp = await fetchWithRetry(
      url,
      { idleTimeoutMs },
      {
        fetcher: options.fetcher,
        label: item.entry.localRel,
        limiter,
        maxAttempts: options.maxAttempts,
        baseBackoffMs: options.baseBackoffMs,
        maxBackoffMs: options.maxBackoffMs,
        maxRetryAfterMs: options.maxRetryAfterMs,
        sleep: options.sleep,
        random: options.random,
        now: options.now,
      },
    );
    if (!verifyPobSha1(resp.body, item.entry.sha1)) {
      const got = crypto.createHash("sha1").update(resp.body).digest("hex");
      throw new UpdateAppError(
        "POE2-UPDATE-ERROR",
        `SHA1 mismatch for '${item.entry.localRel}': expected ${item.entry.sha1}, got ${got}`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    writeNonce += 1;
    writeStagedFileAtomically(item.outPath, resp.body, writeNonce);
    return [item.rel, item.outPath];
  };

  const workers: Array<Promise<void>> = [];
  for (let w = 0; w < maxWorkers; w += 1) {
    workers.push(
      (async () => {
        while (true) {
          const idx = nextIdx;
          nextIdx += 1;
          const item = pending[idx];
          if (item === undefined) {
            return;
          }
          const [rel, outPath] = await downloadOne(item);
          staged.set(rel, outPath);
        }
      })(),
    );
  }
  await Promise.all(workers);
  return staged;
}
