import { AppError, EXIT_CODES, err, ok, type Result } from "@pob4agents/core";
import type { RelicPackRequest, RelicSolver } from "./types.js";

export type {
  CraftAssistedPlan,
  RelicItem,
  RelicPackRequest,
  RelicPlacement,
  RelicSolveResult,
  RelicSolver,
} from "./types.js";

export function validateRelicGridDimensions(
  gridWidth: number,
  gridHeight: number,
): Result<{ readonly gridWidth: number; readonly gridHeight: number }> {
  if (!Number.isInteger(gridWidth) || !Number.isInteger(gridHeight)) {
    return err(
      new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "Relic grid dimensions must be positive integers",
      ),
    );
  }
  if (gridWidth <= 0 || gridHeight <= 0 || gridWidth > 16 || gridHeight > 16) {
    return err(
      new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Relic grid dimensions out of range: ${gridWidth}x${gridHeight}`,
      ),
    );
  }
  return ok({ gridWidth, gridHeight });
}

export function createSkeletonRelicSolver(): RelicSolver {
  return {
    solve(request: RelicPackRequest) {
      const dims = validateRelicGridDimensions(request.gridWidth, request.gridHeight);
      if (!dims.ok) {
        return dims;
      }
      return err(
        new AppError(
          "POE2-NOT-IMPLEMENTED",
          "NotImplemented",
          `2D relic packing solver is scheduled for Wave 1B (items=${request.relics.length})`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    },
  };
}
