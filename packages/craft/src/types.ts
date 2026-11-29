import type { Result } from "@pob4agents/core";

export type AffixSlot = "prefix" | "suffix";

export interface CraftTargetMod {
  readonly modId: string;
  readonly slot: AffixSlot;
  readonly minTier?: number;
}

export interface CraftCaseSpec {
  readonly caseId: string;
  readonly baseType: string;
  readonly itemLevel: number;
  readonly targets: readonly CraftTargetMod[];
  readonly maxBudgetEx?: number;
}

export interface CraftPolicyStep {
  readonly stateKey: string;
  readonly action: string;
  readonly expectedCostEx: number;
  readonly successProbability: number;
}

export interface CraftSolveResult {
  readonly caseId: string;
  readonly converged: boolean;
  readonly expectedCostEx: number;
  readonly iterations: number;
  readonly steps: readonly CraftPolicyStep[];
}

export interface CraftSolver {
  solve(spec: CraftCaseSpec): Result<CraftSolveResult>;
}
