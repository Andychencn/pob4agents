import { AppError, EXIT_CODES, err } from "@pob4agents/core";
import type { CraftCaseSpec, CraftSolver, CraftTargetMod } from "./types.js";

export type {
  AffixSlot,
  CraftCaseSpec,
  CraftPolicyStep,
  CraftSolveResult,
  CraftSolver,
  CraftTargetMod,
} from "./types.js";

export function normalizeCraftTargets(targets: readonly CraftTargetMod[]): CraftTargetMod[] {
  const seen = new Set<string>();
  const normalized: CraftTargetMod[] = [];
  for (const target of targets) {
    const trimmedId = target.modId.trim();
    if (trimmedId.length === 0) {
      continue;
    }
    const key = `${target.slot}:${trimmedId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const entry: CraftTargetMod =
      target.minTier !== undefined
        ? { modId: trimmedId, slot: target.slot, minTier: target.minTier }
        : { modId: trimmedId, slot: target.slot };
    normalized.push(entry);
  }
  return normalized.sort((a, b) => a.modId.localeCompare(b.modId));
}

export function createSkeletonCraftSolver(): CraftSolver {
  return {
    solve(spec: CraftCaseSpec) {
      return err(
        new AppError(
          "POE2-NOT-IMPLEMENTED",
          "NotImplemented",
          `Craft MDP solver is scheduled for Wave 1B (caseId=${spec.caseId})`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    },
  };
}
