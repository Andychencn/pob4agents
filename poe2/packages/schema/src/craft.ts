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

export const AffixSideSchema = z.enum(["prefix", "suffix"]);
export type AffixSide = z.infer<typeof AffixSideSchema>;

export const CraftItemRaritySchema = z.enum(["normal", "magic", "rare", "unique"]);
export type CraftItemRarity = z.infer<typeof CraftItemRaritySchema>;

export const WeightConfidenceSchema = z.enum(["verified", "estimated", "unmeasured"]);
export type WeightConfidence = z.infer<typeof WeightConfidenceSchema>;

export const CraftingModDtoSchema = z.object({
  modId: z.string().min(1),
  modType: z.string().min(1).optional(),
  familyId: z.string().min(1),
  families: z.array(z.string()).optional(),
  affixSide: AffixSideSchema,
  displayTier: z.number().int().positive(),
  requiredLevel: z.number().int().nonnegative(),
  statText: z.string().min(1),
  sourcePool: z.string().min(1).default("normal"),
  fractured: z.boolean().default(false),
  isCrafted: z.boolean().default(false),
  isDesecrated: z.boolean().default(false),
  isAbyssMark: z.boolean().default(false),
});
export type CraftingModDto = z.infer<typeof CraftingModDtoSchema>;

export const WhittlingTargetSchema = z.object({
  modId: z.string().min(1),
  statText: z.string().min(1),
  requiredLevel: z.number().int().nonnegative(),
  affixSide: AffixSideSchema,
  protectedByFracture: z.boolean().optional(),
});
export type WhittlingTarget = z.infer<typeof WhittlingTargetSchema>;

export const WhittlingReportSchema = z.object({
  lowestRequiredLevel: z.number().int().nonnegative().nullable(),
  targets: z.array(WhittlingTargetSchema),
  note: z.string().optional(),
});
export type WhittlingReport = z.infer<typeof WhittlingReportSchema>;

export const CraftUnmodeledBoundarySchema = z.object({
  itemKind: z.enum(["tablet", "relic"]),
  affixPoolSupported: z.boolean(),
  chargesModeled: z.boolean(),
  synthesisModeled: z.boolean(),
  disclaimer: z.string().min(1),
});
export type CraftUnmodeledBoundary = z.infer<typeof CraftUnmodeledBoundarySchema>;

export const CraftInspectOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  baseName: z.string().min(1),
  baseSlug: z.string().min(1),
  rarity: CraftItemRaritySchema,
  ilvl: z.number().int().min(1).max(100),
  corrupted: z.boolean(),
  prefixCount: z.number().int().nonnegative(),
  suffixCount: z.number().int().nonnegative(),
  hasCrafted: z.boolean(),
  hasDesecrated: z.boolean(),
  hasFractured: z.boolean(),
  mods: z.array(CraftingModDtoSchema),
  unresolvedLines: z.array(z.string()).optional(),
  whittling: WhittlingReportSchema.optional(),
  staleBaseWarning: StaleBaseWarningSchema.optional(),
  unmodeledBoundary: CraftUnmodeledBoundarySchema.optional(),
  warnings: z.array(z.string()).optional(),
});
export type CraftInspectOutput = z.infer<typeof CraftInspectOutputSchema>;

export const CraftActionEvalSchema = z.object({
  actionId: z.string().min(1),
  label: z.string().min(1),
  hitProbability: z.number().min(0).max(1),
  expectedAttempts: z.number().positive().nullable(),
  costPerAttemptEx: z.number().nonnegative().optional(),
  expectedCostEx: z.number().nonnegative().nullable().optional(),
  confidence: WeightConfidenceSchema,
  note: z.string().optional(),
});
export type CraftActionEval = z.infer<typeof CraftActionEvalSchema>;

export const CraftOddsOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  baseName: z.string().min(1),
  baseSlug: z.string().min(1),
  ilvl: z.number().int().min(1).max(100),
  targets: z.array(z.string().min(1)),
  confidence: WeightConfidenceSchema,
  actions: z.array(CraftActionEvalSchema),
  staleBaseWarning: StaleBaseWarningSchema.optional(),
  warnings: z.array(z.string()).optional(),
});
export type CraftOddsOutput = z.infer<typeof CraftOddsOutputSchema>;

export const CraftPlanStepSchema = z.object({
  step: z.number().int().positive(),
  stateSummary: z.string().min(1),
  action: z.string().min(1),
  costEx: z.number().nonnegative(),
  successProbability: z.number().min(0).max(1),
  note: z.string().optional(),
});
export type CraftPlanStep = z.infer<typeof CraftPlanStepSchema>;

export const CraftPlanOutputSchema = z.object({
  ok: z.literal(true),
  game: GameIdSchema,
  baseName: z.string().min(1),
  baseSlug: z.string().min(1),
  ilvl: z.number().int().min(1).max(100),
  targets: z.array(z.string().min(1)),
  stateCount: z.number().int().positive(),
  policyIters: z.number().int().nonnegative(),
  expectedEx: z.number().nonnegative(),
  p50Ex: z.number().nonnegative(),
  p80Ex: z.number().nonnegative(),
  p95Ex: z.number().nonnegative(),
  restartRate: z.number().min(0).max(1),
  steps: z.array(CraftPlanStepSchema),
  confidence: WeightConfidenceSchema.optional(),
  warnings: z.array(z.string()).optional(),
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
