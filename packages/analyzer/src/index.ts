import {
  AppError,
  type BridgeHealth,
  type BridgeTransport,
  EXIT_CODES,
  err,
  type Result,
} from "@pob4agents/core";
import { classifyImportInput } from "@pob4agents/importers/pure";

export interface BuildAnalysisRequest {
  readonly source: string;
  readonly fields?: readonly string[] | undefined;
}

export interface BuildStatSummary {
  readonly totalDps: number;
  readonly effectiveHp: number;
  readonly spiritUsed: number;
  readonly spiritMax: number;
}

export interface BuildAnalysisReport {
  readonly sourceKind: string;
  readonly stats: BuildStatSummary;
}

export interface BuildAnalyzer {
  checkBridge(): Promise<Result<BridgeHealth>>;
  analyze(request: BuildAnalysisRequest): Promise<Result<BuildAnalysisReport>>;
}

export function createSkeletonAnalyzer(transport: BridgeTransport): BuildAnalyzer {
  return {
    async checkBridge() {
      return transport.health();
    },

    async analyze(request: BuildAnalysisRequest) {
      const classified = classifyImportInput(request.source);
      if (classified.kind === "unknown") {
        return err(
          new AppError(
            "POE2-IMPORT-ERROR",
            "ImportError",
            "Build analysis requires a valid pobb.in URL, poe.ninja URL, XML, or share code",
            { exitCode: EXIT_CODES.INVALID_ARGS },
          ),
        );
      }
      return err(
        new AppError(
          "POE2-NOT-IMPLEMENTED",
          "NotImplemented",
          `Engine-backed build analysis (${classified.kind}) is scheduled for Wave 1D`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    },
  };
}
