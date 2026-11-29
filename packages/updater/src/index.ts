import { AppError, EXIT_CODES, err, ok, type Result } from "@pob4agents/core";
import { locatePoe2Assets, type Poe2AssetLocations } from "@pob4agents/lua-bridge";

export interface EngineManifest {
  readonly version: string;
  readonly commitSha: string;
  readonly assetRoot: string;
}

export interface UpdateCheckOptions {
  readonly offline?: boolean | undefined;
  readonly assetsDir?: string | undefined;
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
