// SPDX-License-Identifier: GPL-3.0-only
/**
 * Pure Isomorphic entrypoint (`@pob4agents/importers/pure`).
 * STRICT INVARIANT: ZERO `node:*` imports and ZERO Node globals across this file and its entire
 * transitive import graph (safe for Web / Browser / Extension reuse).
 */

export {
  classifyImportInput,
  type DecodedBuildPayload,
  decodeBuildPayloadPure,
  extractActiveSpecNodeIds,
  type ImportSourceKind,
  isWeGameShareUrl,
  looksLikeHtmlChallengePage,
  looksLikeLocalFilePath,
  type ParsedImportSource,
  parseShareUrl,
  validateImportUrlGate,
} from "./build_import/classify.js";
export {
  type EquippedItemRawTuple,
  type ResOverrideMatch,
  type ResOverrideScanResult,
  scanResOverrideLinesInItems,
  stripBondedLinesFromItemRaw,
} from "./build_import/res_override.js";
export {
  convertWeGameBundleToPob2Xml,
  type WeGameConvertOptions,
  type WeGameImportResult,
} from "./build_import/wegame_convert.js";
export {
  collectWeGameExplicitMods,
  extractWeGameItemMods,
  type ParsedWeGameMod,
  renderWeGameItemText,
  SPECIAL_MOD_FIELDS,
} from "./build_import/wegame_item_render.js";
export {
  type SanitizedWeGameBundle,
  sanitizeWeGameItemFields,
  sanitizeWeGameResponses,
  sanitizeWeGameTalentTree,
  WEGAME_METHODS,
  WEGAME_PII_FIELD_NAMES,
  type WeGameMethod,
} from "./build_import/wegame_sanitize.js";
export {
  BUNDLED_COMMON_BASES,
  BUNDLED_COMMON_UNIQUES,
  CATALYST_ZH_TO_EN,
  CLASS_SPECS,
  CLASS_ZH_TO_EN,
  type ClassSpec,
  DEFAULT_QUEST_BOOLEAN_KEYS,
  DEFAULT_QUEST_OPTION_KEYS,
  EQUIPMENT_SLOT_MAP,
  JEWEL_METADATA_ID_TO_BASE,
  PASSIVE_JEWEL_SLOTS,
  RUNE_CN_OVERRIDES,
  RUNE_CN_TO_TW_BRIDGES,
  resolveClassSpecPure,
  resolveJewelBaseFromMetadataId,
} from "./build_import/wegame_tables.js";
export {
  cleanWeGameText,
  type GemCandidate,
  type GemResolution,
  HAS_CJK_RE,
  hasShamanBondedMarker,
  isProgressCounterStat,
  matchBuiltinStatPattern,
  normWeGameKey,
  parseLeadingInt,
  stripShamanBondedPrefix,
  WeGameTranslator,
  type WeGameTranslatorCatalog,
} from "./build_import/wegame_translate.js";
export {
  type Ground10RiskLevel,
  type Ground10RiskMeta,
  type Ground10Surface,
  type GroundRiskOverrideHook,
  type GroundVerificationStatus,
  getGround10RiskMeta,
  getGround10RiskSummary,
} from "./game_data/ground_risk_1_0.js";
export {
  type CompanionRecord,
  parseQuestRewardsLuaText,
  parseSpectresLuaText,
  parseUniquesLuaText,
  type QuestRewardRecord,
  type UniqueItemRecord,
} from "./game_data/lua_parsers.js";
export {
  auditBaseItemTraps,
  type BaseTrapAudit,
  buildTabletRelicZhToEnMap,
  formatTabletOrRelicForRealm,
  ONE_USE_TABLET_UNIQUE_NAMES,
  PSEUDO_TABLET_USES_STAT_ID,
  RELIC_BASES,
  type RelicBaseEntry,
  type ResolvedTabletOrRelicBase,
  resolveTabletOrRelicBase,
  resolveTabletUnique,
  TABLET_BASES,
  TABLET_UNIQUES,
  type TabletBaseEntry,
  type TabletUniqueEntry,
  type TriRealmNameMap,
} from "./game_data/tablet_relic_dict.js";
export {
  buildCxPriceBook,
  CX_METADATA_TO_CANONICAL_KEY,
  type CxPriceBook,
  type CxPriceQuote,
  DEFAULT_CHAOS_RATE_EX,
  DEFAULT_CRAFTING_PRICES_EX,
  DEFAULT_DIVINE_RATE_EX,
  HIGH_CONFIDENCE_VOLUME_DIV,
  MIN_TRUSTED_VOLUME_DIV,
  parsePoe2ScoutPayload,
  parsePoeNinjaExchangePayload,
  resolveCxCanonicalKey,
  type SecondaryPriceFeed,
  TIERED_CURRENCY_CHAINS,
} from "./http/cx_valuation.js";
export {
  deflateGzipPure,
  encodeBase64UrlNoPad,
  gzipDecodeBase64Url,
  gzipEncodeBase64UrlNoPad,
} from "./shared/gzip_pure.js";
export {
  COMPLEXITY_BUDGET_AUTH,
  COMPLEXITY_BUDGET_GUEST,
  type ComplexityEstimate,
  type DualModePreparedQuery,
  estimateQueryComplexity,
  MAX_FILTERS_PER_COUNT_GROUP,
  MAX_SHARDS_PER_COMMAND,
  prepareDualModeQuery,
  type ShardedCandidatePlan,
  shardCountCandidates,
} from "./trade/complexity.js";
export {
  type BuiltGradQuery,
  buildWeightedQueryFromGradients,
  FORBIDDEN_WEIGHTED_STAT_IDS,
  focusToEhpWeight,
  type GradDimEntry,
  type GradQueryBuildOptions,
  type LoadBearingResistDeficit,
  type LoadBearingSlotReport,
  type SlotBuildContext,
  type TradeFocusMode,
} from "./trade/grad_mapper.js";
export {
  type CompactListingRow,
  compactTradeListing,
  computeRobustPriceBand,
  convertPriceToExalted,
  type DeduplicatedListingsResult,
  deduplicateListingsByAccount,
  type RobustPriceBand,
  rerankListingsLocally,
  stripTradeMarkup,
  tradeListingToPob2ItemText,
} from "./trade/listings_valuation.js";
export {
  type ApplyTradeFiltersOptions,
  applyTradeFilters,
  assertSecurableStatusOnly,
  type BuiltTrade2Shortlink,
  buildTrade2Shortlink,
  buildTrade2WebResultUrl,
  decodeTrade2Shortlink,
  extractTopWeightedModIds,
  extractWeightedBodyFromPobQuery,
  lockSecurableQuery,
  type ShortlinkFormat,
  TRADE2_ALLOWED_CURRENCIES,
  TRADE2_GAME_REALM,
  TRADE2_REALM_HOSTS,
} from "./trade/securable.js";
export {
  type AppraiseReportResult,
  buildAppraiseReport,
  buildShoppingList,
  type ShoppingConsumableRow,
  type ShoppingGemAlert,
  type ShoppingGemInput,
  type ShoppingItemInput,
  type ShoppingListInput,
  type ShoppingListItemEntry,
  type ShoppingListResult,
  type ShoppingLocalizationMap,
  type ShoppingMissingTranslation,
} from "./trade/shopping_list.js";
export {
  AMULET_ANOINT_PREFIX,
  buildControlledMetamorphosisQuery,
  buildFromNothingQuery,
  buildMegalomaniacQuery,
  buildTimeLostJewelQuery,
  buildTimelessJewelQuery,
  CONTROLLED_METAMORPHOSIS_RING_PREFIX,
  FROM_NOTHING_KEYSTONE_PREFIX,
  MEGALOMANIAC_ALLOCATES_PREFIX,
  type SpecialJewelCommonOptions,
  type SpecialJewelQueryResult,
  TIMELESS_CONQUEROR_OPTIONS,
  TIMELESS_CONQUEROR_PREFIX,
  TIMELOST_RADIUS_PREFIX,
  type TimelessConqueror,
} from "./trade/special_jewels.js";
export {
  aggregateConsumables,
  type ConsumablesBucket,
  extractAllocatesNotable,
  SOCKET_BOUND_RUNE_NAMES,
  type StrippedItemConsumables,
  stripConsumablesFromItemRaw,
} from "./trade/strip_consumables.js";
