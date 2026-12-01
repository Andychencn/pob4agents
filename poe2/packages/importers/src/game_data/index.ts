// SPDX-License-Identifier: GPL-3.0-only
export {
  type DataQueryKind,
  type DataQueryOptions,
  type DataQueryResult,
  queryGameData,
} from "./data_query.js";
export {
  type EnrichedFactCard,
  type GroundLookupOptions,
  type GroundLookupResult,
  groundQuery,
} from "./ground_query.js";
export {
  type Ground10RiskLevel,
  type Ground10RiskMeta,
  type Ground10Surface,
  type GroundRiskOverrideHook,
  type GroundVerificationStatus,
  getGround10RiskMeta,
  getGround10RiskSummary,
} from "./ground_risk_1_0.js";
export {
  type CompanionRecord,
  parseQuestRewardsLuaText,
  parseSpectresLuaText,
  parseUniquesLuaText,
  type QuestRewardRecord,
  type UniqueItemRecord,
} from "./lua_parsers.js";
export {
  type CatalogEmotionEntry,
  type CatalogGemEntry,
  type CatalogInstillEntry,
  type CatalogRuneEntry,
  type CatalogSpiritSupportEntry,
  type CraftL10nCatalog,
  clearGameDataStoreCache,
  GameDataStore,
  type GameDataStoreOptions,
  getGameDataStore,
  type MissingTranslationEntry,
  type ModPoolSummaryEntry,
  type RuneInstillData,
} from "./store.js";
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
} from "./tablet_relic_dict.js";
