// SPDX-License-Identifier: GPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  AppError,
  EXIT_CODES,
  isRecord,
  parseSemverTuple,
  readOptionalString,
} from "@pob4agents/core";
import {
  LARGE_DOWNLOAD_IDLE_TIMEOUT_MS,
  METADATA_FETCH_TIMEOUT_MS,
  POB2_BUNDLE_MAX_BYTES,
  POB2_ENGINE_BUNDLE_NAME,
  POB2_ZH_PACK_BUNDLE_NAME,
  POBTOOLS_DATA_ONLY_PREFIXES,
  POBTOOLS_META_FILENAME,
  resolveReleaseTagOverride,
  STATE_DEGRADED_NETWORK,
  STATE_DEGRADED_ROLLBACK,
  STATE_UP_TO_DATE,
  STATE_UPDATED,
} from "../constants.js";
import { EngineGateError, EngineLockError, isProgrammingError, UpdateAppError } from "../errors.js";
import { fetchWithRetry, type SleepFn } from "../net/download_throttle.js";
import { assetUrl, channelJsonUrl, decodeResponseText, type HttpFetcher } from "../net/releases.js";
import {
  isSignatureVerificationError,
  SIG_NAME,
  SUMS_NAME,
  verifySignedSha256Sums,
} from "../net/signature.js";
import { extractZipSafely } from "../zh_pack/zip_extract.js";
import { STAGING_DIRNAME, withEngineUpdateLock } from "./engine_lock.js";
import { parsePobManifest, SLIM_WIN32_RUNTIME_DLLS } from "./manifest.js";
import { ensurePosixPermissions } from "./posix_runtime.js";
import {
  applyStagedFilesWithGate,
  defaultEngineGateProbe,
  type EngineProbeFn,
  makeSnapshotRecord,
} from "./staging.js";
import type { LocalEngineVersions, UpdateStateSnapshot } from "./state.js";

const METADATA_RETRY_ATTEMPTS = 3;
const METADATA_BACKOFF_BASE_MS = 200;

export interface GitCodeInstallOptions {
  readonly engDir: string;
  readonly rtDir: string;
  readonly env: Readonly<NodeJS.ProcessEnv>;
  readonly platform: NodeJS.Platform;
  readonly fetcher: HttpFetcher;
  readonly includeZh?: boolean | undefined;
  readonly releaseTag?: string | undefined;
  readonly gitcodeChannelUrl?: string | undefined;
  readonly gitcodeDownloadBase?: string | undefined;
  readonly publicKeys?: readonly string[] | undefined;
  readonly probeFn?: EngineProbeFn | undefined;
  readonly idleTimeoutMs?: number | undefined;
  readonly maxAttempts?: number | undefined;
  readonly baseBackoffMs?: number | undefined;
  readonly maxRetryAfterMs?: number | undefined;
  readonly sleep?: SleepFn | undefined;
}

/**
 * Run two async branches under a shared `AbortController`: if either rejects,
 * abort the sibling immediately and wait for BOTH to settle before rethrowing.
 */
export async function runParallelAbortable<A, B>(
  first: (signal: AbortSignal) => Promise<A>,
  second: (signal: AbortSignal) => Promise<B>,
): Promise<readonly [A, B]> {
  const controller = new AbortController();
  let hasError = false;
  let firstError: unknown = null;
  const recordFail = (err: unknown): never => {
    if (!hasError) {
      hasError = true;
      firstError = err;
    }
    if (!controller.signal.aborted) {
      controller.abort(err);
    }
    throw err;
  };
  const [resA, resB] = await Promise.allSettled([
    first(controller.signal).catch(recordFail),
    second(controller.signal).catch(recordFail),
  ]);
  if (hasError) {
    throw firstError;
  }
  if (resA.status === "rejected") {
    throw resA.reason;
  }
  if (resB.status === "rejected") {
    throw resB.reason;
  }
  return [resA.value, resB.value] as const;
}

function removeIfSymlinkOrFile(targetPath: string): void {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(targetPath);
  } catch {
    return;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    fs.rmSync(targetPath, { recursive: true, force: true });
  }
}

export async function resolveGitCodeReleaseTag(options: {
  readonly fetcher: HttpFetcher;
  readonly env: Readonly<NodeJS.ProcessEnv>;
  readonly releaseTag?: string | undefined;
  readonly gitcodeChannelUrl?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly maxAttempts?: number | undefined;
  readonly baseBackoffMs?: number | undefined;
  readonly maxRetryAfterMs?: number | undefined;
  readonly sleep?: SleepFn | undefined;
}): Promise<string> {
  const override = resolveReleaseTagOverride(options.releaseTag, options.env);
  if (override !== null) {
    return override;
  }
  const url = channelJsonUrl({
    source: "gitcode",
    env: options.env,
    gitcodeChannelUrl: options.gitcodeChannelUrl,
  });
  const resp = await fetchWithRetry(
    url,
    { timeoutMs: METADATA_FETCH_TIMEOUT_MS, signal: options.signal },
    {
      fetcher: options.fetcher,
      label: "GitCode bucket/pob2.json",
      rejectEmptyBody: true,
      signal: options.signal,
      maxAttempts: options.maxAttempts ?? METADATA_RETRY_ATTEMPTS,
      baseBackoffMs: options.baseBackoffMs ?? METADATA_BACKOFF_BASE_MS,
      maxRetryAfterMs: options.maxRetryAfterMs,
      sleep: options.sleep,
    },
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeResponseText(resp));
  } catch (err) {
    throw new UpdateAppError("POE2-UPDATE-ERROR", "GitCode bucket/pob2.json is not valid JSON.", {
      exitCode: EXIT_CODES.INVALID_ARGS,
      cause: err,
    });
  }
  if (!isRecord(parsed)) {
    throw new UpdateAppError(
      "POE2-UPDATE-ERROR",
      "GitCode bucket/pob2.json must be a JSON object.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const ver = (readOptionalString(parsed, "version") ?? "").trim();
  if (ver.length === 0 || parseSemverTuple(ver) === null) {
    throw new UpdateAppError(
      "POE2-UPDATE-ERROR",
      `GitCode bucket/pob2.json has invalid version '${ver}'.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return ver.startsWith("poe2-v") ? ver : `poe2-v${ver.replace(/^v/i, "")}`;
}

async function fetchVerifiedGitCodeSums(
  tag: string,
  options: GitCodeInstallOptions,
): Promise<Record<string, string>> {
  const sumsUrl = assetUrl(tag, SUMS_NAME, {
    source: "gitcode",
    env: options.env,
    gitcodeDownloadBase: options.gitcodeDownloadBase,
  });
  const sigUrl = assetUrl(tag, SIG_NAME, {
    source: "gitcode",
    env: options.env,
    gitcodeDownloadBase: options.gitcodeDownloadBase,
  });
  const retryCommon = {
    fetcher: options.fetcher,
    rejectEmptyBody: true,
    maxAttempts: options.maxAttempts ?? METADATA_RETRY_ATTEMPTS,
    baseBackoffMs: options.baseBackoffMs ?? METADATA_BACKOFF_BASE_MS,
    maxRetryAfterMs: options.maxRetryAfterMs,
    sleep: options.sleep,
  };
  const [sumsResp, sigResp] = await runParallelAbortable(
    (signal) =>
      fetchWithRetry(
        sumsUrl,
        { timeoutMs: METADATA_FETCH_TIMEOUT_MS, signal },
        { ...retryCommon, label: `${tag}/${SUMS_NAME}`, signal },
      ),
    (signal) =>
      fetchWithRetry(
        sigUrl,
        { timeoutMs: METADATA_FETCH_TIMEOUT_MS, signal },
        { ...retryCommon, label: `${tag}/${SIG_NAME}`, signal },
      ),
  );
  return verifySignedSha256Sums(sumsResp.body, decodeResponseText(sigResp), {
    publicKeys: options.publicKeys,
    label: `${tag}/${SUMS_NAME}`,
  });
}

async function downloadAndVerifyGitCodeBundle(
  tag: string,
  bundleName: string,
  expectedSha256: string,
  signal: AbortSignal,
  options: GitCodeInstallOptions,
): Promise<Uint8Array> {
  const url = assetUrl(tag, bundleName, {
    source: "gitcode",
    env: options.env,
    gitcodeDownloadBase: options.gitcodeDownloadBase,
  });
  const idleTimeoutMs = options.idleTimeoutMs ?? LARGE_DOWNLOAD_IDLE_TIMEOUT_MS;
  const resp = await fetchWithRetry(
    url,
    { idleTimeoutMs, signal },
    {
      fetcher: options.fetcher,
      label: bundleName,
      rejectEmptyBody: true,
      signal,
      maxAttempts: options.maxAttempts,
      baseBackoffMs: options.baseBackoffMs,
      maxRetryAfterMs: options.maxRetryAfterMs,
      sleep: options.sleep,
    },
  );
  if (resp.body.byteLength > POB2_BUNDLE_MAX_BYTES) {
    throw new UpdateAppError(
      "POE2-UPDATE-ERROR",
      `GitCode bundle '${bundleName}' exceeds maximum allowed size (${resp.body.byteLength} > ${POB2_BUNDLE_MAX_BYTES} bytes).`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        details: {
          source: "gitcode",
          tag,
          asset: bundleName,
          bytes: resp.body.byteLength,
          maxBytes: POB2_BUNDLE_MAX_BYTES,
        },
      },
    );
  }
  const actual = crypto.createHash("sha256").update(resp.body).digest("hex").toLowerCase();
  if (actual !== expectedSha256.trim().toLowerCase()) {
    throw new UpdateAppError(
      "POE2-UPDATE-ERROR",
      `SHA256 mismatch for '${bundleName}': expected ${expectedSha256}, got ${actual}.`,
      { exitCode: EXIT_CODES.INVALID_ARGS, details: { source: "gitcode", tag, asset: bundleName } },
    );
  }
  return resp.body;
}

function readZhMeta(metaPath: string | undefined): {
  readonly pobToolsVersion: string | null;
  readonly pobToolsTag: string | null;
  readonly dataVersion: string | null;
} {
  if (metaPath === undefined || !fs.existsSync(metaPath)) {
    return { pobToolsVersion: null, pobToolsTag: null, dataVersion: null };
  }
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    if (!isRecord(raw)) {
      return { pobToolsVersion: null, pobToolsTag: null, dataVersion: null };
    }
    return {
      pobToolsVersion: readOptionalString(raw, "pobToolsVersion") ?? null,
      pobToolsTag: readOptionalString(raw, "pobToolsTag") ?? null,
      dataVersion: readOptionalString(raw, "dataVersion") ?? null,
    };
  } catch {
    return { pobToolsVersion: null, pobToolsTag: null, dataVersion: null };
  }
}

async function stageGitCodeDualBundles(
  tag: string,
  options: GitCodeInstallOptions,
): Promise<{
  readonly staged: Map<string, string>;
  readonly pobVersion: string;
  readonly pobToolsVersion: string | null;
  readonly pobToolsTag: string | null;
  readonly dataVersion: string | null;
}> {
  const sums = await fetchVerifiedGitCodeSums(tag, options);
  const engineSha = Object.hasOwn(sums, POB2_ENGINE_BUNDLE_NAME)
    ? sums[POB2_ENGINE_BUNDLE_NAME]
    : undefined;
  if (!engineSha) {
    throw new UpdateAppError(
      "POE2-UPDATE-ERROR",
      `GitCode release '${tag}' does not list '${POB2_ENGINE_BUNDLE_NAME}' in ${SUMS_NAME}. Wait for a PoE2 release with dual engine bundles or install offline with --from-dir.`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        details: { source: "gitcode", tag, missingAsset: POB2_ENGINE_BUNDLE_NAME },
      },
    );
  }
  const zhPackSha = Object.hasOwn(sums, POB2_ZH_PACK_BUNDLE_NAME)
    ? sums[POB2_ZH_PACK_BUNDLE_NAME]
    : undefined;
  if (!zhPackSha) {
    throw new UpdateAppError(
      "POE2-UPDATE-ERROR",
      `GitCode release '${tag}' does not list '${POB2_ZH_PACK_BUNDLE_NAME}' in ${SUMS_NAME}. Wait for a PoE2 release with dual engine bundles or install offline with --from-dir.`,
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
        details: { source: "gitcode", tag, missingAsset: POB2_ZH_PACK_BUNDLE_NAME },
      },
    );
  }

  const [engineZip, zhZip] = await runParallelAbortable(
    (signal) =>
      downloadAndVerifyGitCodeBundle(tag, POB2_ENGINE_BUNDLE_NAME, engineSha, signal, options),
    (signal) =>
      downloadAndVerifyGitCodeBundle(tag, POB2_ZH_PACK_BUNDLE_NAME, zhPackSha, signal, options),
  );

  const stagingDir = path.join(options.engDir, STAGING_DIRNAME);
  removeIfSymlinkOrFile(stagingDir);
  fs.mkdirSync(stagingDir, { recursive: true });
  const engExtractDir = path.join(stagingDir, "_gitcode_engine");
  const zhExtractDir = path.join(stagingDir, "_gitcode_zh");
  fs.rmSync(engExtractDir, { recursive: true, force: true });
  fs.rmSync(zhExtractDir, { recursive: true, force: true });

  try {
    const engineFiles = extractZipSafely(engineZip, engExtractDir, {
      onlyPrefixes: ["PoE2"],
    });
    const manifestPath = engineFiles.get("PoE2/manifest.xml");
    if (manifestPath === undefined || !engineFiles.has("PoE2/Launch.lua")) {
      throw new UpdateAppError(
        "POE2-UPDATE-ERROR",
        `'${POB2_ENGINE_BUNDLE_NAME}' is missing required PoE2/manifest.xml or PoE2/Launch.lua.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (
      options.platform === "win32" &&
      (!engineFiles.has("PoE2/lua51.dll") || !engineFiles.has("PoE2/zlib1.dll"))
    ) {
      throw new UpdateAppError(
        "POE2-UPDATE-ERROR",
        `'${POB2_ENGINE_BUNDLE_NAME}' is missing required Windows runtime DLLs (PoE2/lua51.dll, PoE2/zlib1.dll).`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const manifest = parsePobManifest(fs.readFileSync(manifestPath, "utf8"), {
      includeWin32Runtime: options.platform === "win32",
      slim: true,
    });

    const includeZh = options.includeZh !== false;
    const zhPrefixes = includeZh
      ? [...POBTOOLS_DATA_ONLY_PREFIXES, POBTOOLS_META_FILENAME]
      : ["Data/bridge", POBTOOLS_META_FILENAME];
    const zhFiles = extractZipSafely(zhZip, zhExtractDir, {
      skipPrefixes: ["PoE1", "PoE2"],
      onlyPrefixes: zhPrefixes,
    });
    if (!zhFiles.has("Data/bridge/bridge.lua")) {
      throw new UpdateAppError(
        "POE2-UPDATE-ERROR",
        `'${POB2_ZH_PACK_BUNDLE_NAME}' is missing required Data/bridge/bridge.lua.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const zhMeta = readZhMeta(zhFiles.get(POBTOOLS_META_FILENAME));

    const staged = new Map<string, string>();
    for (const [rel, full] of engineFiles.entries()) {
      if (options.platform !== "win32") {
        const parts = rel.split("/");
        if (parts.length === 2 && SLIM_WIN32_RUNTIME_DLLS.has((parts[1] ?? "").toLowerCase())) {
          continue;
        }
      }
      staged.set(rel, full);
    }
    for (const [rel, full] of zhFiles.entries()) {
      staged.set(rel, full);
    }

    return {
      staged,
      pobVersion: manifest.version,
      pobToolsVersion: zhMeta.pobToolsVersion,
      pobToolsTag: zhMeta.pobToolsTag,
      dataVersion: zhMeta.dataVersion,
    };
  } catch (err) {
    fs.rmSync(engExtractDir, { recursive: true, force: true });
    fs.rmSync(zhExtractDir, { recursive: true, force: true });
    throw err;
  }
}

export async function bootstrapEngineFromGitCode(
  options: GitCodeInstallOptions,
): Promise<UpdateStateSnapshot> {
  const tag = await resolveGitCodeReleaseTag(options);
  const prepared = await stageGitCodeDualBundles(tag, options);
  const gateProbe: EngineProbeFn =
    options.probeFn ??
    ((dir) => defaultEngineGateProbe(dir, { env: options.env, platform: options.platform }));
  const applyRes = await applyStagedFilesWithGate(options.engDir, prepared.staged, {
    probeFn: gateProbe,
  });
  if (!applyRes.ok) {
    const errMsg = applyRes.error ?? "gate_result failed";
    makeSnapshotRecord(STATE_DEGRADED_ROLLBACK, options.engDir, options.rtDir, options.env, {
      remotePobVersion: prepared.pobVersion,
      source: "gitcode",
      releaseTag: tag,
      networkError: errMsg,
      rolledBack: applyRes.rolledBack,
    });
    throw new EngineGateError(errMsg);
  }
  ensurePosixPermissions(options.engDir, options.platform);
  return makeSnapshotRecord(STATE_UPDATED, options.engDir, options.rtDir, options.env, {
    localPobVersion: prepared.pobVersion,
    remotePobVersion: prepared.pobVersion,
    pobToolsVersion: prepared.pobToolsVersion,
    pobToolsTag: prepared.pobToolsTag,
    dataVersion: prepared.dataVersion,
    source: "gitcode",
    releaseTag: tag,
    updatedFilesCount: prepared.staged.size,
    signatureVerified: true,
    manifestSignatureVerified: true,
    pobToolsSignatureVerified: true,
    ...(applyRes.probe !== null ? { probe: applyRes.probe } : {}),
  });
}

export async function checkAndApplyGitCodeUpdates(
  options: GitCodeInstallOptions & {
    readonly localVers: LocalEngineVersions;
    readonly prevState: Readonly<Record<string, unknown>>;
    readonly checkOnly?: boolean | undefined;
    readonly force?: boolean | undefined;
  },
): Promise<UpdateStateSnapshot> {
  let tag: string;
  try {
    tag = await resolveGitCodeReleaseTag(options);
  } catch (err) {
    if (
      isProgrammingError(err) ||
      isSignatureVerificationError(err) ||
      (err instanceof AppError && err.code === "POE2-INVALID-ARGS")
    ) {
      throw err;
    }
    const detail = err instanceof Error ? err.message : String(err);
    return makeSnapshotRecord(STATE_DEGRADED_NETWORK, options.engDir, options.rtDir, options.env, {
      localPobVersion: options.localVers.localPobVersion,
      source: "gitcode",
      networkError: detail,
    });
  }

  const prevTag = readOptionalString(options.prevState, "releaseTag") ?? null;
  const needsUpdate = options.force === true || prevTag !== tag;
  if (!needsUpdate || options.checkOnly === true) {
    return makeSnapshotRecord(STATE_UP_TO_DATE, options.engDir, options.rtDir, options.env, {
      localPobVersion: options.localVers.localPobVersion,
      remotePobVersion: needsUpdate
        ? tag
        : (readOptionalString(options.prevState, "remotePobVersion") ??
          options.localVers.localPobVersion),
      source: "gitcode",
      releaseTag: options.checkOnly ? prevTag : tag,
      remoteReleaseTag: tag,
      updateAvailable: needsUpdate,
    });
  }

  try {
    return await withEngineUpdateLock(options.engDir, async () => {
      const prepared = await stageGitCodeDualBundles(tag, options);
      const applyRes = await applyStagedFilesWithGate(options.engDir, prepared.staged, {
        probeFn: options.probeFn,
      });
      if (!applyRes.ok) {
        return makeSnapshotRecord(
          STATE_DEGRADED_ROLLBACK,
          options.engDir,
          options.rtDir,
          options.env,
          {
            localPobVersion: options.localVers.localPobVersion,
            remotePobVersion: prepared.pobVersion,
            source: "gitcode",
            releaseTag: prevTag,
            networkError: applyRes.error ?? "gate_result failed",
            rolledBack: applyRes.rolledBack,
          },
        );
      }
      ensurePosixPermissions(options.engDir, options.platform);
      return makeSnapshotRecord(STATE_UPDATED, options.engDir, options.rtDir, options.env, {
        localPobVersion: prepared.pobVersion,
        remotePobVersion: prepared.pobVersion,
        pobToolsVersion: prepared.pobToolsVersion,
        pobToolsTag: prepared.pobToolsTag,
        dataVersion: prepared.dataVersion,
        source: "gitcode",
        releaseTag: tag,
        updatedFilesCount: prepared.staged.size,
        signatureVerified: true,
        manifestSignatureVerified: true,
        pobToolsSignatureVerified: true,
        ...(applyRes.probe !== null ? { probe: applyRes.probe } : {}),
      });
    });
  } catch (err) {
    if (err instanceof EngineLockError) {
      return makeSnapshotRecord(STATE_UP_TO_DATE, options.engDir, options.rtDir, options.env, {
        localPobVersion: options.localVers.localPobVersion,
        remotePobVersion: options.localVers.localPobVersion,
        source: "gitcode",
        updateAvailable: true,
        updateSkipped: err.message,
      });
    }
    throw err;
  }
}
