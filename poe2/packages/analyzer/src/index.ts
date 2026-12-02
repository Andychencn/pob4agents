// SPDX-License-Identifier: GPL-3.0-only
// ============================================================================
// Worker Adapter & Version Stamp
// ============================================================================

export {
  attachVersionStamp,
  type BuildVersionStampOptions,
  buildVersionStamp,
  inferPatchFromTreeVersion,
  TARGET_GAME_PATCH,
  TARGET_MAJOR_MINOR,
  type VersionStamp,
  type VersionStampMeta,
} from "./version_stamp.js";
export {
  type AnalyzerWorker,
  createInMemorySlotHistory,
  createTransportWorkerAdapter,
  ensureAnalyzerWorker,
  isAnalyzerWorker,
  makeNoOpError,
  pctDelta,
  roundTo,
  type SlotHistoryAdapter,
  type SlotHistoryDepths,
  type TransportAdapterOptions,
} from "./worker_adapter.js";

// ============================================================================
// Core Build Inspection (`summary`, `notes`, `items`, `skills`, `tree`, `config`)
// ============================================================================

export {
  type AllocatedTreeResult,
  type BuildConfigResult,
  type BuildNotesResult,
  type BuildSummaryPoints,
  type BuildSummaryResult,
  buildSummary,
  type EquippedItemsResult,
  extractBuildNotes,
  fetchCleanNotesData,
  type InspectItemsOptions,
  inspectAllocatedTree,
  inspectBaseline,
  inspectBuildConfig,
  inspectEquippedItems,
  inspectSkillGroups,
  type SkillGroupsResult,
  type SkillGroupWeaponSetBinding,
} from "./inspect.js";

// ============================================================================
// Deep Audit, 4-Dim Dehydration, #36, #19, #15 & `diagnose`
// ============================================================================

export {
  type DeepAuditOptions,
  type DeepAuditResult,
  type DiagnoseOptions,
  type DiagnoseResult,
  diagnoseBuild,
  runDeepAudit,
} from "./audit/deep_audit.js";
export {
  type AuditQuestRewardsOptions,
  auditCampaignQuestRewards,
  auditLineageSupportConflicts,
  type CampaignQuestRewardSpec,
  type CampaignQuestRewardsAudit,
  KNOWN_LINEAGE_SUPPORTS,
  type LineageConflictEntry,
  type LineageSupportAudit,
  type MissedQuestReward,
  type PermanentQuestCategory,
  type StructuredQuestRewardMetadata,
  scanUnparsedMods,
  type UnparsedModEntry,
  type UnparsedModsAudit,
} from "./audit/l2_quest_lineage.js";
export {
  auditIncursionLimbs,
  BUILTIN_INTEGER_QUALITY_RULES,
  compareIncursionLimbs,
  type DetectQualityBreakpointsOptions,
  detectQualityBreakpoints,
  type EquippedIncursionLimb,
  type EvaluateManaCurveOptions,
  evaluateManaSustainabilityCurve,
  INCURSION_LIMB_SLOTS,
  type IncursionLimbCandidate,
  type IncursionLimbComparisonRow,
  type IncursionLimbSlot,
  type IncursionLimbsAudit,
  isIncursionLimbSlot,
  type ManaCurvePoint,
  type ManaSustainabilityAudit,
  QUALITY_TARGET_TIERS,
  type QualityBreakpointJump,
  type QualityBreakpointRule,
  type QualityBreakpointsAudit,
  qualityRulesFromGemRecords,
} from "./audit/mana_limbs.js";
export { detectWorkerResOverrideLines } from "./audit/res_override.js";
export {
  auditDirtyConfigAttribution,
  auditPaddingEhpSupports,
  classifyWeaponSetSwapFinding,
  DEFAULT_OVERCAP_TARGET,
  type DirtyConfigAudit,
  type DirtyConfigEntry,
  type EvaluateResistancesOptions,
  evaluateResistancesCapOvercap,
  IDEAL_OVERCAP_UPPER,
  PADDING_EHP_SUPPORT_GEMS,
  type PaddingEhpSupportSpec,
  type PaddingEhpSupportWarning,
  type WeaponSetSwapFinding,
} from "./audit/rules.js";

// ============================================================================
// 5-Dim Compare, Tree Diff, Unique Ranker, #37 Ablation & Live Rune/Instill Eval
// ============================================================================

export {
  type BuildSourceResolver,
  type CompareBuildsOptions,
  type CompareBuildsResult,
  type CompareDimensionRow,
  compareBuilds,
  DEFAULT_BUILD_SOURCE_RESOLVER,
  type DiffBuildsOptions,
  type DiffBuildsResult,
  diffBuilds,
  diffBuildXmls,
  type ResolvedBuildSource,
  resolveLocalBuildSource,
} from "./compare/compare.js";
export {
  type AllocModeChangeEntry,
  type ComputeTreeDiffOptions,
  computeTreeDiff,
  type TreeDiffReport,
  type TreeNodeDiffEntry,
  type WeaponSetDiffSection,
  type WeaponSetsDiff,
} from "./compare/tree_diff.js";
export {
  type AblateItemAffixesOptions,
  type AblateItemAffixesResult,
  type AblationVariantSpec,
  type AffixAblationRow,
  ablateItemAffixes,
  generateItemAblationVariants,
  type RankUniquesOptions,
  type RankUniquesResult,
  rankUniquesForBuild,
} from "./eval/items_eval.js";
export {
  type BuildProfile,
  type EvaluateInstillsLiveOptions,
  type EvaluateRunesLiveOptions,
  evalItemRawDeltasLive,
  evaluateInstillsLive,
  evaluateRunesLive,
  extractBuildProfile,
  findEquippedSlotRaw,
  type LiveParetoRankingReport,
  parseTooltipMetricDelta,
  readMetricValue,
} from "./eval/live_eval.js";
export {
  type CompareDimensionKey,
  type ParsedXmlTreeSpec,
  parseActiveTreeSpecFromXml,
  spliceDimensionXml,
} from "./xml_utils.js";

// ============================================================================
// CoW `what-if` (`equip | tree | skill | config | apply`) + #TG-TS3 `POE2-NO-OP`
// ============================================================================

export {
  normalizeCanonicalBuildRaw,
  normalizeItemTextForCompare,
} from "./what_if/helpers.js";
export {
  normalizeWhatIfSpec,
  parseConfigValue,
  runWhatIf,
  runWhatIfVariants,
  type WhatIfExecutionOptions,
  type WhatIfExecutionResult,
  type WhatIfModEdit,
  type WhatIfMutationSpec,
  whatIfApply,
  whatIfConfig,
  whatIfEquip,
  whatIfSkill,
  whatIfTree,
} from "./what_if/what_if.js";

// ============================================================================
// #14 Anti-1.0 Special Jewel Radar & #23/#18 Buy-vs-Craft / Craft For-Slot
// ============================================================================

export {
  type BuyVsCraftOrchestratorInput,
  type BuyVsCraftOrchestratorReport,
  type CraftForSlotCandidateResult,
  type CraftForSlotInput,
  type CraftForSlotReport,
  type CraftSlotCandidateBundle,
  optimizeCraftForSlot,
  orchestrateBuyVsCraft,
  type SecurableMarketPricer,
  type SecurablePriceQuote,
  type SecurableQuoteRequest,
} from "./craft_orchestrator.js";
export {
  type BuildJewelTradeDescriptorInput,
  buildSecurableJewelDescriptor,
  computeShortestPathHops,
  discoverRuntimeTreeTopology,
  findNodesInRadius,
  JEWEL_RADIUS_SIZES,
  type JewelTradeQueryDescriptor,
  type JewelTradeStatFilter,
  loadTreeTopologyFromEngineDir,
  parseTreeTopologyFromLua,
  type RuntimeTreeTopology,
  radiusTierToTradeOption,
  SPECIAL_JEWEL_FAMILIES,
  type SpecialJewelCandidate,
  type SpecialJewelFamily,
  type SpecialJewelRadarOptions,
  type SpecialJewelRadarReport,
  type SpecialJewelTradeKind,
  scanSpecialJewelRadar,
  type TopologyNode,
} from "./jewel/radar.js";
export { topologyToTreeGraph } from "./jewel/solver_graph.js";
