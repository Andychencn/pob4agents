// SPDX-License-Identifier: GPL-3.0-only
export {
  classifyImportInput,
  type DecodedBuildPayload,
  decodeBuildPayloadPure,
  extractActiveSpecNodeIds,
  type ImportSourceKind,
  isPoeNinjaCharacterUrl,
  isWeGameShareUrl,
  looksLikeHtmlChallengePage,
  looksLikeLocalFilePath,
  type ParsedImportSource,
  parseShareUrl,
  validateImportUrlGate,
} from "./classify.js";
export {
  BODY_ARMOUR_IDOL_BONDED_LINES,
  FOX_IDOL_ENABLER_PATTERNS,
  formatFoxIdolUnsimulatedWarning,
  hasFoxIdolEnablerInRaw,
  isBodyArmourSlotName,
  isFoxIdolName,
  isIdolSocketableName,
  normalizeBondedModText,
  type PartitionedBodyArmourBonded,
  partitionItemBondedLines,
} from "./fixups/fox_idol_bonded.js";
export {
  applyPostLoadFixups,
  type CleanBuildNotes,
  detectWorkerResOverrideLines,
  type FixupBridgeCaller,
  fetchCleanNotes,
  type PostLoadFixupsOptions,
  type PostLoadFixupsResult,
} from "./fixups/post_load.js";
export {
  type EquippedItemRawTuple,
  type ResOverrideMatch,
  type ResOverrideScanResult,
  scanResOverrideLinesInItems,
  stripBondedLinesFromItemRaw,
} from "./fixups/res_override.js";
export {
  type AnalyzeBuildXmlOptions,
  analyzeBuildXmlPostLoadWarnings,
  type BondedAffectedItem,
  extractEquippedItemsFromXml,
  formatBondedNonShamanWarning,
  formatTreeDisconnectedWarning,
  parseBuildMetaFromXml,
  scanNonShamanBondedInXml,
  type XmlBuildMeta,
  type XmlEquippedItem,
  type XmlPostLoadAnalysisResult,
} from "./fixups/scan.js";
export {
  discoverLocalPob2BuildDirs,
  type ImportedLocalBuild,
  importLocalPob2Build,
  type LocalBuildEntry,
  type ScanLocalBuildsOptions,
  type ScanLocalBuildsResult,
  scanLocalPob2Builds,
} from "./local_builds.js";
export {
  type BuildImporter,
  createBuildImporter,
  type ImportedBuildPayload,
  type ResolveBuildSourceOptions,
  type ResolvedBuildSource,
  resolvePoe2BuildSource,
} from "./resolver.js";
export {
  checkPublicHttpsUrl,
  fetchPublicHttps,
  isPublicIpAddress,
  MAX_URL_REDIRECTS,
  type UrlGuardOptions,
} from "./url_guard.js";
export {
  convertWeGameBundleToPob2Xml,
  type WeGameConvertOptions,
  type WeGameImportResult,
} from "./wegame/convert.js";
export {
  buildWeGameConvertOptionsFromEngine,
  createWeGameTranslatorFromStore,
  type FetchWeGameShareOptions,
  fetchWeGameShare,
  parseWeGameShareUrl,
  WEGAME_API_BASE,
  WEGAME_MAX_RESPONSE_BYTES,
  type WeGameEndpointPoster,
} from "./wegame/fetch.js";
export {
  collectWeGameExplicitMods,
  extractWeGameItemMods,
  type ParsedWeGameMod,
  renderWeGameItemText,
  SPECIAL_MOD_FIELDS,
} from "./wegame/item_render.js";
export {
  type SanitizedWeGameBundle,
  sanitizeWeGameItemFields,
  sanitizeWeGameResponses,
  sanitizeWeGameTalentTree,
  WEGAME_METHODS,
  WEGAME_PII_FIELD_NAMES,
  type WeGameMethod,
} from "./wegame/sanitize.js";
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
} from "./wegame/tables.js";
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
} from "./wegame/translate.js";
export {
  extractXmlImportSummaryAndStats,
  type XmlImportSummary,
  type XmlImportSummaryAndStats,
} from "./xml_summary.js";
export { decodeXmlEntities, readXmlAttr } from "./xml_text.js";
