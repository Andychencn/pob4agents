// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, err, ok, type Result } from "@pob4agents/core";
import { locatePoe2Assets, type Poe2AssetLocations } from "@pob4agents/lua-bridge";
import { checkAndApplyUpdates, type IncrementalUpdateOptions } from "./bootstrap.js";
import { STATE_UP_TO_DATE } from "./constants.js";

export interface EngineManifest {
  readonly version: string;
  readonly commitSha: string;
  readonly assetRoot: string;
}

export interface UpdateCheckOptions {
  readonly offline?: boolean | undefined;
  readonly assetsDir?: string | undefined;
  readonly engineDir?: string | undefined;
  readonly runtimeDir?: string | undefined;
  readonly mirror?: string | null | undefined;
  readonly source?: string | null | undefined;
  readonly fetcher?: IncrementalUpdateOptions["fetcher"] | undefined;
}

export interface UpdateCheckResult {
  readonly upToDate: boolean;
  readonly localAssets: Poe2AssetLocations;
  readonly remoteVersion?: string | undefined;
}

export interface EngineUpdater {
  inspectLocalAssets(options?: UpdateCheckOptions): Result<Poe2AssetLocations>;
  checkForUpdates(options?: UpdateCheckOptions): Promise<Result<UpdateCheckResult>>;
}

export function createSkeletonUpdater(): EngineUpdater {
  return {
    inspectLocalAssets(options: UpdateCheckOptions = {}) {
      try {
        return ok(locatePoe2Assets({ assetsDir: options.assetsDir }));
      } catch (error) {
        if (error instanceof AppError) {
          return err(error);
        }
        const message = error instanceof Error ? error.message : String(error);
        return err(
          new AppError("POE2-UPDATE-ERROR", "UpdateError", message, {
            exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
          }),
        );
      }
    },

    async checkForUpdates(options: UpdateCheckOptions = {}) {
      if (options.offline) {
        const local = this.inspectLocalAssets(options);
        if (!local.ok) {
          return local;
        }
        return ok({ upToDate: true, localAssets: local.value });
      }
      return err(
        new AppError(
          "POE2-NOT-IMPLEMENTED",
          "NotImplemented",
          "Remote PoE2 engine update checks are scheduled for Wave 1C",
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    },
  };
}

export function createEngineUpdater(): EngineUpdater {
  return {
    inspectLocalAssets(options: UpdateCheckOptions = {}) {
      try {
        return ok(locatePoe2Assets({ assetsDir: options.assetsDir }));
      } catch (error) {
        if (error instanceof AppError) {
          return err(error);
        }
        const message = error instanceof Error ? error.message : String(error);
        return err(
          new AppError("POE2-UPDATE-ERROR", "UpdateError", message, {
            exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
          }),
        );
      }
    },

    async checkForUpdates(options: UpdateCheckOptions = {}) {
      const local = this.inspectLocalAssets(options);
      if (!local.ok) {
        return local;
      }
      if (options.offline) {
        return ok({ upToDate: true, localAssets: local.value });
      }
      try {
        const snap = await checkAndApplyUpdates({
          engineDir: options.engineDir,
          runtimeDir: options.runtimeDir,
          mirror: options.mirror,
          source: options.source,
          fetcher: options.fetcher,
          checkOnly: true,
        });
        return ok({
          upToDate: snap.state === STATE_UP_TO_DATE && snap.updateAvailable !== true,
          localAssets: local.value,
          ...(snap.remotePobVersion !== null ? { remoteVersion: snap.remotePobVersion } : {}),
        });
      } catch (error) {
        if (error instanceof AppError) {
          return err(error);
        }
        const message = error instanceof Error ? error.message : String(error);
        return err(
          new AppError("POE2-UPDATE-ERROR", "UpdateError", message, {
            exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
            cause: error,
          }),
        );
      }
    },
  };
}

export {
  type ApplyStagedResult,
  applyStagedFilesWithGate,
  type BootstrapEngineOptions,
  type BootstrapPrecheckOptions,
  type BootstrapPrecheckResult,
  bootstrapEngine,
  checkAndApplyUpdates,
  type EngineProbeFn,
  type EngineProbeResult,
  type IncrementalUpdateOptions,
  runBootstrapPrecheck,
} from "./bootstrap.js";
export {
  CHANGELOG_SEEN_FILENAME,
  type ChangelogSuppressionContext,
  type ConsumeStartupChangelogOptions,
  changelogSeenPath,
  consumeStartupChangelogNotice,
  isChangelogNoticeSuppressed,
  loadBundledChangelog,
  markChangelogSeen,
  readChangelogSeen,
  resolveBundledChangelogPath,
} from "./changelog_state.js";
export {
  APP_DIR_NAME,
  BOOTSTRAP_PRECHECK_TIMEOUT_MS,
  GITHUB_MIRROR_PREFIXES,
  OK_STATES,
  PACKAGE_VERSION,
  POB2_CHANNEL_JSON_URL,
  POB2_DEFAULT_BRANCH,
  POB2_DOWNLOAD_BASE,
  POB2_GITCODE_CHANNEL_JSON_URL,
  POB2_GITCODE_DOWNLOAD_BASE,
  POB2_MANIFEST_URL,
  POBTOOLS_APP_ONLY_PREFIXES,
  POBTOOLS_DATA_ONLY_PREFIXES,
  POBTOOLS_DOWNLOAD_BASE,
  POBTOOLS_LATEST_URL,
  POBTOOLS_META_FILENAME,
  POSIX_LUAJIT_COMMIT,
  POSIX_LUAJIT_TARBALL_SHA256,
  POSIX_LUAJIT_TARBALL_URL,
  POSIX_LUAUTF8_TAG,
  POSIX_LUAUTF8_TARBALL_SHA256,
  POSIX_LUAUTF8_TARBALL_URL,
  RELEASE_SOURCES,
  type ReleaseSource,
  resolveCacheDir,
  resolveEngineRoot,
  resolveMirror,
  resolveProxy,
  resolveReleaseSource,
  resolveRuntimeDir,
  rewriteGithubUrl,
  SEED_DATA_SUBDIRS,
  SEED_POE2_SUBDIRS,
  STATE_BOOTSTRAP_MISSING,
  STATE_DEGRADED_NETWORK,
  STATE_DEGRADED_ROLLBACK,
  STATE_UP_TO_DATE,
  STATE_UPDATED,
  UPDATE_STATE_FILENAME,
  USER_AGENT,
  validateProxyUrl,
} from "./constants.js";
export {
  BACKUP_DIRNAME,
  backupFile,
  backupInTheWay,
  discardBackup,
  LOCK_FILENAME,
  recoverIdleEngine,
  restoreInterruptedApply,
  STAGING_DIRNAME,
  unrestoredSwap,
  withEngineUpdateLock,
} from "./engine_lock.js";
export {
  BOOTSTRAP_NO_CUSTOM_SCRIPT_WARNING,
  createBootstrapPrecheckError,
  createRuntimeDirPermissionError,
  EngineBusyError,
  EngineGateError,
  EngineLockError,
  isPermissionError,
  redactProxyUrl,
  redactUpdaterSecrets,
  UpdateAppError,
  type UpdaterContractCode,
} from "./errors.js";
export { isFileLockStale, releaseFileLock, tryAcquireFileLock } from "./file_lock.js";
export {
  createHttpFetcher,
  isLoopbackUrl,
  resolveHttpFetcher,
  shouldBypassProxy,
} from "./http_fetch.js";
export {
  type AtomicWriteOptions,
  atomicWriteJson,
  atomicWriteText,
  ensureWritableDir,
  readJsonRecord,
  type WritableDirFsOps,
} from "./json_io.js";
export {
  type ActiveLangResult,
  currentLang,
  DEFAULT_LANG,
  getActiveLang,
  invalidEnvLang,
  langToDataSubdir,
  normalizeLang,
  type SetLangResult,
  SUPPORTED_LANGS,
  type SupportedLang,
  setActiveLang,
} from "./locale_cfg.js";
export {
  buildManifestFileUrl,
  diffPobManifest,
  isSlimManifestEntry,
  type ManifestDiffResult,
  type ManifestFileEntry,
  type ParseManifestOptions,
  type PobManifest,
  parsePobManifest,
  SLIM_IMAGE_EXTS,
  SLIM_WIN32_RUNTIME_DLLS,
  verifyPobSha1,
} from "./manifest.js";
export {
  POBTOOLS_UPDATE_PUBLIC_KEYS,
  verifyPobToolsManifest,
  verifyPobToolsSignature,
} from "./pobtools_trust.js";
export {
  type ExtractZipOptions,
  extractZipSafely,
  fetchPobToolsLatestInfo,
  type PobToolsAssetDescriptor,
  type PobToolsLatestInfo,
  type StagePobToolsResult,
  stagePobToolsAssets,
} from "./pobtools_zip.js";
export {
  checkPosixRuntimeHealth,
  ensurePosixPermissions,
  POSIX_RUNTIME_FILES,
  POSIX_RUNTIME_STAMP,
  POSIX_SELF_TEST_LUA,
  type PosixRuntimeHealth,
  posixRuntimeIsCurrent,
  runtimeAssetName,
  runtimePin,
  selfTestPosixRuntime,
} from "./posix_runtime.js";
export {
  assetUrl,
  channelJsonUrl,
  decodeResponseText,
  fetchSignedSums,
  type HttpFetcher,
  type HttpFetchInit,
  type HttpFetchResponse,
  isNewerReleaseVersion,
  latestReleaseTag,
  type ReleaseFetchOptions,
  releasePlatformTag,
  verifyFetchedPayloadSignature,
} from "./releases.js";
export {
  ED25519_SIGNATURE_HEADERS,
  ed25519Verify,
  extractHeaderSignature,
  isSignatureVerificationError,
  parseSha256Sums,
  RELEASE_PUBLIC_KEYS,
  SIG_NAME,
  SignatureVerificationError,
  type SignatureVerificationOptions,
  type SignatureVerificationResult,
  SUMS_NAME,
  verifyArchiveSignature,
  verifyLocalDirSignature,
  verifyManifestSignature,
  verifySignedSha256Sums,
  verifySums,
} from "./signature.js";
export { defaultEngineGateProbe } from "./staging.js";
export {
  buildUserHint,
  detectLocalVersions,
  formatStderrUpdateAlert,
  getUpdateStatePath,
  getUpdateWarning,
  type LocalEngineVersions,
  loadUpdateState,
  saveUpdateState,
  seedFromLocalDir,
  type UpdateStateSnapshot,
} from "./state.js";
