// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, err, ok, type Result } from "@pob4agents/core";
import { reconstructRelicPlacements, solveRelicPool } from "./relic/exact_cover.js";
import type { RelicPackRequest, RelicPlacement, RelicSolver } from "./types.js";

export { type SolveFixGapsInput, solveFixGaps } from "./rebalance/fix_gaps.js";
export {
  type StatSnapshotFromPobStatsOptions,
  type StrippedRunesResult,
  statSnapshotFromPobStats,
  stripReplaceableRunesFromItemRaw,
} from "./rebalance/net_gap.js";
export {
  type AugmentSideEffects,
  formatMaxResDeltas,
  formatMaxResDropWarning,
  inspectAugmentSideEffects,
  parseAugmentStatVector,
} from "./rebalance/rune_effects.js";
export {
  buildDeficitOptionsFromReservations,
  buildOfflineSpiritPackOptions,
  CAMPAIGN_SPIRIT_QUESTS,
  type CurrentSpiritReservation,
  detectMissingCampaignSpiritQuests,
  type ExcludedSpiritOption,
  filterCompatibleSpiritOptions,
  isSpiritActiveGemName,
  OFFLINE_SPIRIT_BUFF_PRESETS,
  type SolveSpiritPlanInput,
  SPIRIT_ACTIVE_NAMES,
  type SpiritCompatibilityContext,
  solveDeficitKnapsack,
  solveForwardSpiritKnapsack,
  solveSpiritPlan,
} from "./rebalance/spirit.js";
export {
  ATTRIBUTE_NODE_STEP,
  buildStage5Fallback,
  type CatalystSpec,
  estimateCatalystGains,
  type NonSpiritStatKey,
  POE2_CATALYSTS,
  solveAttributeRespec,
  solveCatalystUpgrades,
} from "./rebalance/step_attributes_catalysts.js";
export {
  type SolveRuneAllocationOptions,
  solveRuneAllocation,
} from "./rebalance/step_runes.js";
export {
  type AttributeKey,
  type AttributeNodeInfo,
  type AttributeSwapAction,
  allHardFloorsMet,
  auditResistances,
  type CatalystUpgradeAction,
  type ElementalKey,
  type EquippedSlotAudit,
  effectiveAttrDeficits,
  effectiveAttrSurpluses,
  type FixGapsReport,
  type MissingSpiritQuest,
  REBALANCE_STAT_KEYS,
  RESISTANCE_POLICY,
  type RebalanceStatKey,
  type ResistanceAuditReport,
  type ResistanceElementAudit,
  type ResistanceKey,
  type ResistancePolicy,
  resistanceHardDeficits,
  resistanceOvercapNeeds,
  type SocketAssignment,
  type SpiritKnapsackPlan,
  type SpiritOption,
  type Stage1AttributePlan,
  type Stage2RunePlan,
  type Stage3CatalystPlan,
  type Stage5PurchaseFallback,
  type StatSnapshot,
  spiritDeficit,
} from "./rebalance/types.js";
export {
  type AssembledRegex,
  assembleBoundedRegex,
  greedySetCover,
  gteIntRegex,
  lteIntRegex,
  runeCount,
  type SetCoverResult,
} from "./regex/compressor.js";
export {
  MAX_REGEX_CHARS,
  parseWaystoneBricksDoc,
  type RegexCompileResult,
  type RegexMode,
  type RegexNumericFilters,
  type StarterCurrency,
  type StarterVendorRegexOptions,
  type TabletRegexPreset,
  type WaystoneBrickEntry,
  type WaystoneBricksDoc,
  type WaystoneBuildProfile,
  type WaystoneDecoyEntry,
} from "./regex/types.js";
export {
  type CompileTabletRegexOptions,
  type CompileWaystoneOptions,
  compileStarterVendorRegex,
  compileTabletRegex,
  compileWaystoneRegex,
  deriveWaystoneBricksForBuild,
  listWaystoneBricks,
  resolveWaystoneBrickKey,
  WAYSTONE_BRICK_ALIASES,
  type WaystoneBrickListItem,
  type WaystoneBrickListResult,
} from "./regex/waystone.js";

export {
  type BuildRelicTradeQueryOptions,
  buildRelicTradeQuery,
  findRelicShape,
  findRelicShapeByKey,
  localizedRelicBase,
  parseRelicShapeKey,
  parseRelicStatFilter,
  type RelicStatFilterInput,
  type ValidateRelicAffixOptions,
  validateRelicAffixes,
} from "./relic/affix_and_trade.js";
export {
  generatePlacements,
  reconstructRelicPlacements,
  type SolveRelicPoolOptions,
  solveRelicPool,
} from "./relic/exact_cover.js";
export {
  parseRelicPoolDoc,
  RELIC_R10_DISCLOSURE,
  type RelicAffixValidationResult,
  type RelicBoardSpec,
  type RelicCellPlacement,
  type RelicExactCoverResult,
  type RelicLayout,
  type RelicPoolDoc,
  type RelicPoolItem,
  type RelicShapeKey,
  type RelicShapeSpec,
  type RelicTradeCurrency,
  type RelicTradeQueryResult,
  SEKHEMA_DEFAULT_BOARD,
  SEKHEMA_RELIC_SHAPES,
  type SecurableRelicQueryPayload,
} from "./relic/types.js";

export {
  type EmotionEntry,
  goldRespecCostForLevel,
  type InstillRecipe,
  lookupInstill,
  lookupInstillByRecipe,
  lookupRune,
  parseRuneInstillCatalog,
  type RuneEntry,
  type RuneInstillCatalog,
  type RuneSlotEffect,
  recipeKey,
  type SpiritSupportEntry,
  searchInstills,
} from "./rune/catalog.js";
export {
  DEFAULT_CATALYST_PRICES_EX,
  DEFAULT_EMOTION_PRICES_EX,
  DEFAULT_RUNE_PRICES_EX,
  formatOrderedRecipe,
  isExcludedJewelEmotion,
  normalizeEmotionName,
  type PricedInstillRecipe,
  type PriceLookup,
  priceInstillRecipe,
  resolveEmotionPriceEx,
  resolveRunePriceEx,
} from "./rune/pricing.js";
export {
  computeParetoFrontier,
  type ParetoRankingReport,
  type RankedCandidate,
  type RankInstillationsOptions,
  type RankRunesOptions,
  rankInstillationsOffline,
  rankRunesOffline,
  scoreStatLinesOffline,
} from "./rune/ranker.js";
export {
  applyAnointToAmuletRaw,
  applyRunesToItemRaw,
  eligibleRunesForItem,
  extractExistingAnoint,
  parseSocketedAugmentOverride,
  parseSocketedEffectModifiers,
  type ResolveAugmentTypesOptions,
  resolveItemAugmentTypes,
  resolveRuneEffectsForItem,
  type SocketParityResult,
  socketEffectMultiplier,
  VALID_MODRUNE_SLOT_KEYS,
} from "./rune/socket_rules.js";
export {
  compareAscii,
  compareStringArrays,
  encodeTrade2SearchUrl,
  isRealm,
  isRecord,
  isUnknownArray,
  makeSecurableStatus,
  normLookupKey,
  parseRealm,
  REALM_URLS,
  REALMS,
  type Realm,
  roundDecimals,
  type SecurableTrade2Status,
} from "./shared/guards.js";
export {
  auditReverseRoll,
  buildCnL1DegradedNotice,
  detectTabletRealm,
  type InspectTabletOptions,
  inspectTablet,
} from "./tablet/inspect.js";
export {
  candidateMapStats,
  isExcludedDefaultTradeLeague,
  type ResolvedRealmMetaPair,
  resolveRealmMetaBundle,
  resolveSemanticIntent,
  selectDefaultTradeLeague,
  TABLET_SEMANTIC_INTENTS,
} from "./tablet/meta_resolver.js";
export {
  canonicalUniqueName,
  DEFAULT_TABLET_SLOTS,
  type EvaluateBuildWarningsContext,
  evaluateBuildWarnings,
  extractBuildStatsSnapshot,
  isTabletBudget,
  isTabletStrategy,
  MAX_ELASTIC_TABLET_SLOTS,
  type PlanTabletOptions,
  parseBudget,
  parseStrategy,
  planTablet,
  STRATEGY_BASES,
  STRATEGY_INTENTS,
  TABLET_MAP_HINT_TEMPLATES,
  TABLET_VERSION_CONFIG,
  type TabletVersionConfig,
  type TabletWaystoneSlotThreshold,
  unlockedSlotsForWaystone,
} from "./tablet/plan.js";
export {
  type BuildStatsSnapshot,
  type BuildWarning,
  type BuildWarningCode,
  CANONICAL_TABLET_BASES,
  type CandidateStat,
  type CnL1DegradedNotice,
  ONE_USE_TABLET_UNIQUES,
  type OpenSlots,
  type ParsedTabletMod,
  PSEUDO_USES_REMAINING_ID,
  type RawTrade2RealmDocs,
  type RealmMeta,
  type ResolvedStat,
  type ReverseRollAudit,
  type SecurableTabletQueryBody,
  type SecurableTabletQueryPayload,
  TABLET_BASE_LOCALIZATION_HINTS,
  TABLET_BUDGETS,
  TABLET_R10_DISCLOSURE,
  TABLET_STRATEGIES,
  TABLET_UNIQUE_BASE_MAP,
  TABLET_UNIQUE_LOCALIZATION_HINTS,
  type TabletBudget,
  type TabletInspectResult,
  type TabletPlanResult,
  type TabletRarity,
  type TabletStrategy,
  type TabletVerdict,
  TEN_USE_TABLET_UNIQUES,
  type Trade2StatFilter,
  type Trade2StatGroup,
} from "./tablet/types.js";
export {
  ASCENDANCY_RESPEC_MULTIPLIER,
  buildTreeGraph,
  computeGoldRespecCost,
  isSubgraphConnectedToRoots,
  NORMAL_RESPEC_MULTIPLIER,
  type PruneNodesOptions,
  pruneNodes,
  type RankWheelsOptions,
  rankWheels,
  steinerShortestPath,
} from "./tree/optimizers.js";
export type {
  GoldRespecBreakdown,
  PassiveNodeKind,
  PruneCandidate,
  SteinerPathResult,
  TreeGraph,
  TreeNode,
  WeaponSetAllocMode,
  WeaponSetCandidateNode,
  WeaponSetPlanInput,
  WeaponSetPlanResult,
  WeaponSwapAuditOptions,
  WeaponSwapGapFinding,
  WeaponSwapSurvivalAudit,
  WheelRankItem,
} from "./tree/types.js";
export {
  auditWeaponSwapSurvival,
  MAX_WEAPON_SET_POINTS,
  planWeaponSetAllocation,
} from "./tree/weapon_set.js";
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

export function createRelicSolver(blockedCells: readonly number[] = []): RelicSolver {
  return {
    solve(request: RelicPackRequest) {
      const dims = validateRelicGridDimensions(request.gridWidth, request.gridHeight);
      if (!dims.ok) {
        return dims;
      }
      const totalCells = request.gridWidth * request.gridHeight;
      const legalCells = Math.max(1, totalCells - blockedCells.length);
      const board = {
        rows: request.gridHeight,
        cols: request.gridWidth,
        blockedCells,
        legalCells,
      };
      const poolRelics = request.relics.map((r) => ({
        id: r.id,
        width: r.width,
        height: r.height,
        score: Math.max(0, Math.round(r.score)),
        tags: [],
      }));
      const solved = solveRelicPool({
        board,
        maxTagCaps: {},
        relics: poolRelics,
      });
      const best = solved.top5[0];
      if (best === undefined) {
        return ok({ totalScore: 0, placedCount: 0, placements: [] });
      }
      const coords = reconstructRelicPlacements(board, poolRelics, best.relicIds) ?? [];
      const placements: RelicPlacement[] = coords.map((p) => ({
        relicId: p.relicId,
        x: p.col,
        y: p.row,
        rotated: false,
      }));
      return ok({
        totalScore: best.score,
        placedCount: placements.length,
        placements,
      });
    },
  };
}
