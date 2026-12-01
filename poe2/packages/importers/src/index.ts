// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, err } from "@pob4agents/core";
import { type BuildImporter, classifyImportInput } from "./build_import/index.js";

export * from "./build_import/index.js";
export * from "./game_data/index.js";
export * from "./http/index.js";
export {
  deflateGzipPure,
  encodeBase64UrlNoPad,
  gzipDecodeBase64Url,
  gzipEncodeBase64UrlNoPad,
} from "./shared/gzip_pure.js";
export * from "./trade/index.js";

/**
 * Legacy Phase 0 skeleton helper retained for backward compatibility with existing consumers/tests.
 * Prefer `createBuildImporter()` / `resolvePoe2BuildSource()` for live/full build resolution.
 */
export function createSkeletonImporter(): BuildImporter {
  return {
    async importBuild(rawInput: string) {
      const parsed = classifyImportInput(rawInput);
      if (parsed.kind === "unknown") {
        return err(
          new AppError(
            "POE2-IMPORT-ERROR",
            "ImportError",
            "Unrecognized PoE2 build import source",
            { exitCode: EXIT_CODES.INVALID_ARGS },
          ),
        );
      }
      return err(
        new AppError(
          "POE2-NOT-IMPLEMENTED",
          "NotImplemented",
          `Build import fetching/decoding for '${parsed.kind}' is scheduled for Wave 1C`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    },
  };
}
