import { AppError, EXIT_CODES, err, type Result } from "@pob4agents/core";
import { classifyImportInput, type ParsedImportSource } from "./pure.js";

export { classifyImportInput, type ImportSourceKind, type ParsedImportSource } from "./pure.js";

export interface ImportedBuildPayload {
  readonly source: ParsedImportSource;
  readonly xml: string;
}

export interface BuildImporter {
  importBuild(rawInput: string): Promise<Result<ImportedBuildPayload>>;
}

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
