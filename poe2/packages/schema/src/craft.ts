// SPDX-License-Identifier: GPL-3.0-only
import { z } from "zod";
import { GameIdSchema } from "./envelope.js";

export const StaleBasePrefixSchema = z.enum(["Expert", "Advanced"]);
export type StaleBasePrefix = z.infer<typeof StaleBasePrefixSchema>;

/**
 * Structured `#34-B3` warning emitted for removed PoE2 0.1 `Expert` / `Advanced` item bases.
 */
export const StaleBaseWarningSchema = z.object({
  kind: z.literal("stale-base"),
  code: z.literal("POE2-STALE-BASE"),
  legacyPrefix: StaleBasePrefixSchema,
  rawBase: z.string().min(1),
  canonicalBase: z.string().min(1).optional(),
  patchRemoved: z.string().min(1),
  message: z.string().min(1),
  remediation: z.string().min(1),
});
export type StaleBaseWarning = z.infer<typeof StaleBaseWarningSchema>;

// Craft plan output. These mirror the result types of `@pob4agents/craft` (`CraftPlan`,
// `PolicyStep`, `ActionEval`, `WhittlingReport`, `BuyVsCraftComparison`); a CLI test fails
// when either side changes without the other.

export const WeightConfidenceSchema = z.enum([
  "exact_deterministic",
  "verified_community",
  "empirical_estimate",
  "unmeasured",
]);
export type WeightConfidence = z.infer<typeof WeightConfidenceSchema>;

export const AffixSideSchema = z.enum(["prefix", "suffix", "implicit", "enchant", "rune", "none"]);
export type AffixSide = z.infer<typeof AffixSideSchema>;

export const WhittlingTargetSchema = z.object({
  modId: z.string(),
  statText: z.string(),
  affixSide: AffixSideSchema,
  displayTier: z.number(),
  requiredLevel: z.number(),
  isProtected: z.boolean(),
  removeProbability: z.number().min(0).max(1),
});
export type WhittlingTarget = z.infer<typeof WhittlingTargetSchema>;

export const WhittlingReportSchema = z.object({
  minRequiredLevel: z.number().nullable(),
  targets: z.array(WhittlingTargetSchema).readonly(),
  collateralRisk: z.number(),
  isTied: z.boolean(),
  collateralAlert: z.boolean(),
  summary: z.string(),
});
export type WhittlingReport = z.infer<typeof WhittlingReportSchema>;

export const CraftActionEvalSchema = z.object({
  lever: z.string(),
  omens: z.array(z.string()).readonly(),
  stepCostEx: z.number(),
  hitProbability: z.number().min(0).max(1),
  expectedCostPerHitEx: z.number().nullable(),
  collateralRisk: z.number(),
  weightConfidence: WeightConfidenceSchema,
  notes: z.string(),
  whittling: WhittlingReportSchema.nullable(),
});
export type CraftActionEval = z.infer<typeof CraftActionEvalSchema>;

export const CraftPolicyStepSchema = z.object({
  stepIndex: z.number().int(),
  stage: z.string(),
  action: z.string(),
  omens: z.array(z.string()).readonly(),
  goal: z.string(),
  stepCostEx: z.number(),
  hitProbability: z.number().min(0).max(1),
  onMiss: z.string(),
  weightConfidence: WeightConfidenceSchema,
  notes: z.string(),
});
export type CraftPolicyStep = z.infer<typeof CraftPolicyStepSchema>;

export const BuyVsCraftVerdictSchema = z.enum([
  "buy_finished",
  "craft_from_fractured",
  "craft_from_normal",
]);

export const BuyVsCraftOptionSchema = z.object({
  strategy: BuyVsCraftVerdictSchema,
  totalExpectedEx: z.number(),
  baseCostEx: z.number(),
  craftCostEx: z.number(),
});

export const BuyVsCraftComparisonSchema = z.object({
  recommendation: BuyVsCraftVerdictSchema,
  bestExpectedEx: z.number(),
  savingsVsSecondBestEx: z.number(),
  options: z.array(BuyVsCraftOptionSchema).readonly(),
  notes: z.string(),
});
export type BuyVsCraftComparisonDto = z.infer<typeof BuyVsCraftComparisonSchema>;

/** `@pob4agents/craft` `CraftPlan`: the MDP plan for one base and target set. */
export const CraftPlanSchema = z.object({
  game: z.literal("poe2"),
  patch: z.string(),
  baseType: z.string(),
  baseSlug: z.string(),
  ilvl: z.number().int(),
  targets: z.array(z.string()).readonly(),
  expectedCostEx: z.number(),
  expectedCostDiv: z.number().nullable(),
  p50CostEx: z.number(),
  p80CostEx: z.number(),
  p95CostEx: z.number(),
  restartRate: z.number().min(0).max(1),
  mdpStatesSolved: z.number().int(),
  mdpIterations: z.number().int(),
  recommendation: z.enum(["craft", "buy", "stop_loss_restart"]),
  weightConfidence: WeightConfidenceSchema,
  policySteps: z.array(CraftPolicyStepSchema).readonly(),
  candidateActions: z.array(CraftActionEvalSchema).readonly(),
  warnings: z.array(z.string()).readonly(),
  usedFallbackPrices: z.boolean(),
  buyPriceEx: z.number().nullable(),
  buyVsCraft: BuyVsCraftComparisonSchema.nullable(),
});
export type CraftPlanDto = z.infer<typeof CraftPlanSchema>;

/**
 * `pob2 craft plan --json` and `pob2 craft next --json`: the plan plus where its prices came
 * from; `next` adds the inspected item, and `--compare-market` adds the market quotes.
 */
export const CraftPlanOutputSchema = CraftPlanSchema.extend({
  ok: z.literal(true),
  cxSource: z.string(),
  inspection: z.record(z.string(), z.unknown()).optional(),
  marketQuote: z.record(z.string(), z.unknown()).optional(),
  securableLocked: z.boolean().optional(),
  authTier: z.string().optional(),
  finishedQuote: z.unknown().optional(),
  fracturedQuote: z.unknown().optional(),
});
export type CraftPlanOutput = z.infer<typeof CraftPlanOutputSchema>;

export const WhatIfMetricDeltaSchema = z.object({
  before: z.number().finite(),
  after: z.number().finite(),
  delta: z.number().finite(),
  deltaPct: z.number().finite().nullable(),
});
export type WhatIfMetricDelta = z.infer<typeof WhatIfMetricDeltaSchema>;

export const WhatIfOpResultSchema = z.object({
  op: z.string().min(1),
  applied: z.boolean(),
  noOp: z.boolean().optional(),
  detail: z.string().optional(),
  connectivityWarning: z.string().optional(),
  degradedWarning: z.string().optional(),
});
export type WhatIfOpResult = z.infer<typeof WhatIfOpResultSchema>;

export const WhatIfOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  target: z.string().min(1),
  applied: z.boolean(),
  ops: z.array(WhatIfOpResultSchema),
  delta: z.record(z.string(), WhatIfMetricDeltaSchema),
  restoreFallback: z.string().min(1).nullable().optional(),
  warnings: z.array(z.string()).optional(),
});
export type WhatIfOutput = z.infer<typeof WhatIfOutputSchema>;

export const HallucinationWarningSchema = z.object({
  game: GameIdSchema.or(z.literal("poe1")),
  ruleId: z.string().min(1),
  category: z.enum(["false_friend", "legacy_patch", "zh_mistranslation", "stale_base"]),
  trigger: z.string().min(1),
  warning: z.string().min(1),
  poe1Behavior: z.string(),
  poe2Behavior: z.string(),
  canonicalTerm: z.string().optional(),
  patchVersion: z.string().optional(),
  remediation: z.string().optional(),
  sourceRef: z.string().optional(),
});
export type HallucinationWarning = z.infer<typeof HallucinationWarningSchema>;

export const FactCardSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  category: z.string().min(1),
  tags: z.array(z.string()),
  poe1_or_stale_trap: z.string(),
  poe2_live_rule: z.string().min(1),
  formula_expr: z.string().default(""),
  source_ref: z.string().min(1),
  patch_verified: z.string().min(1),
});
export type FactCardRaw = z.infer<typeof FactCardSchema>;
