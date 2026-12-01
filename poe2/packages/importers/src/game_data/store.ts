// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { buildFactCardIndex, type FactCardIndex, foldHan, parseFactCards } from "@pob4agents/core";
import { locatePoe2Assets, type Poe2AssetLocations, resolveGameDir } from "@pob4agents/lua-bridge";
import type { Trade2Realm } from "@pob4agents/schema";
import {
  isRecord,
  normalizeLookupKey,
  readOptionalBoolean,
  readOptionalNumber,
  readOptionalString,
  readStringArray,
} from "../shared/guards.js";
import {
  type CompanionRecord,
  parseQuestRewardsLuaText,
  parseSpectresLuaText,
  parseUniquesLuaText,
  type QuestRewardRecord,
  type UniqueItemRecord,
} from "./lua_parsers.js";
import {
  buildTabletRelicZhToEnMap,
  RELIC_BASES,
  TABLET_BASES,
  TABLET_UNIQUES,
} from "./tablet_relic_dict.js";

export interface CatalogRuneEntry {
  readonly name: string;
  readonly zhCn: string;
  readonly zhTw: string;
  readonly kind: string;
  readonly isSocketBound: boolean;
  readonly reqLevel: number;
  readonly slots: Readonly<Record<string, readonly string[]>>;
}

export interface CatalogEmotionEntry {
  readonly short: string;
  readonly legacyName: string;
  readonly liveName: string;
  readonly metadataId: string;
  readonly tier: number;
}

export interface CatalogInstillEntry {
  readonly nodeId: number;
  readonly name: string;
  readonly zhCn: string;
  readonly recipe: readonly string[];
  readonly stats: readonly string[];
}

export interface CatalogSpiritSupportEntry {
  readonly name: string;
  readonly skillId: string;
  readonly spiritCost: number;
  readonly zhCn: string;
}

export interface RuneInstillData {
  readonly version: string;
  readonly runes: readonly CatalogRuneEntry[];
  readonly socketBoundNames: ReadonlySet<string>;
  readonly emotions: readonly CatalogEmotionEntry[];
  readonly instills: readonly CatalogInstillEntry[];
  readonly goldRespecPrices: readonly number[];
  readonly spiritSupports: readonly CatalogSpiritSupportEntry[];
}

export interface CatalogGemEntry {
  readonly name: string;
  readonly isSupport: boolean;
  readonly gemId: string;
  readonly skillId: string;
  readonly variantId: string;
  readonly isItemGranted: boolean;
  readonly zhCn: string;
  readonly zhTw: string;
}

export interface ModPoolSummaryEntry {
  readonly modId: string;
  readonly name: string;
  readonly affix: string;
  readonly group: string;
  readonly ilvl: number;
  readonly weight: number;
  readonly text: string;
  readonly itemClassSlug: string;
}

export interface CraftL10nCatalog {
  readonly version: string;
  readonly baseToSlug: Readonly<Record<string, string>>;
  readonly zhToBase: Readonly<Record<string, string>>;
  readonly zhStatTemplates: Readonly<Record<string, string>>;
}

export interface MissingTranslationEntry {
  readonly kind: "stat" | "base" | "unique" | "gem" | "rune";
  readonly idOrKey: string;
  readonly realm: Trade2Realm;
  readonly fallbackEn: string;
}

export interface GameDataStoreOptions {
  readonly assetsDir?: string | undefined;
  readonly dataDir?: string | undefined;
  readonly engineDir?: string | undefined;
  readonly l10nDir?: string | undefined;
  readonly spectresLuaPath?: string | undefined;
  readonly questRewardsLuaPath?: string | undefined;
}

function readJsonFileSync(filePath: string): unknown {
  const buf = fs.readFileSync(filePath);
  const text = filePath.endsWith(".gz")
    ? zlib.gunzipSync(buf).toString("utf8")
    : buf.toString("utf8");
  return JSON.parse(text);
}

function parseRuneSlots(rawSlots: unknown): Readonly<Record<string, readonly string[]>> {
  if (!isRecord(rawSlots)) {
    return {};
  }
  const out: Record<string, readonly string[]> = {};
  for (const [slotName, slotVal] of Object.entries(rawSlots)) {
    if (isRecord(slotVal)) {
      out[slotName] = readStringArray(slotVal, "stats");
    } else if (Array.isArray(slotVal)) {
      const strs: string[] = [];
      for (const s of slotVal) {
        if (typeof s === "string") {
          strs.push(s);
        }
      }
      out[slotName] = strs;
    }
  }
  return out;
}

function parseRuneInstillJson(raw: unknown): RuneInstillData {
  if (!isRecord(raw)) {
    return {
      version: "0.5.5",
      runes: [],
      socketBoundNames: new Set(),
      emotions: [],
      instills: [],
      goldRespecPrices: [],
      spiritSupports: [],
    };
  }
  const runes: CatalogRuneEntry[] = [];
  const socketBoundNames = new Set<string>();
  if (Array.isArray(raw.runes)) {
    for (const item of raw.runes) {
      if (!isRecord(item)) {
        continue;
      }
      const name = readOptionalString(item, "name") ?? "";
      if (name.length === 0) {
        continue;
      }
      const isSocketBound = readOptionalBoolean(item, "is_socket_bound") ?? false;
      if (isSocketBound) {
        socketBoundNames.add(name);
      }
      runes.push({
        name,
        zhCn: readOptionalString(item, "zh_cn") ?? "",
        zhTw: readOptionalString(item, "zh_tw") ?? "",
        kind: readOptionalString(item, "kind") ?? "Rune",
        isSocketBound,
        reqLevel: readOptionalNumber(item, "req_level") ?? 0,
        slots: parseRuneSlots(item.slots),
      });
    }
  }

  const emotions: CatalogEmotionEntry[] = [];
  if (Array.isArray(raw.emotions)) {
    for (const item of raw.emotions) {
      if (!isRecord(item)) {
        continue;
      }
      const short = readOptionalString(item, "short") ?? "";
      if (short.length === 0) {
        continue;
      }
      emotions.push({
        short,
        legacyName: readOptionalString(item, "legacy_name") ?? `Distilled ${short}`,
        liveName: readOptionalString(item, "live_name") ?? `Liquid ${short}`,
        metadataId: readOptionalString(item, "metadata_id") ?? "",
        tier: readOptionalNumber(item, "tier") ?? 0,
      });
    }
  }

  const instills: CatalogInstillEntry[] = [];
  if (Array.isArray(raw.instills)) {
    for (const item of raw.instills) {
      if (!isRecord(item)) {
        continue;
      }
      const name = readOptionalString(item, "name") ?? "";
      if (name.length === 0) {
        continue;
      }
      instills.push({
        nodeId: readOptionalNumber(item, "node_id") ?? 0,
        name,
        zhCn: readOptionalString(item, "zh_cn") ?? "",
        recipe: readStringArray(item, "recipe"),
        stats: readStringArray(item, "stats"),
      });
    }
  }

  const goldRespecPrices: number[] = [];
  if (Array.isArray(raw.gold_respec_prices)) {
    for (const val of raw.gold_respec_prices) {
      if (typeof val === "number" && Number.isFinite(val)) {
        goldRespecPrices.push(val);
      }
    }
  }

  const spiritSupports: CatalogSpiritSupportEntry[] = [];
  if (Array.isArray(raw.spirit_supports)) {
    for (const item of raw.spirit_supports) {
      if (!isRecord(item)) {
        continue;
      }
      const name = readOptionalString(item, "name") ?? "";
      if (name.length === 0) {
        continue;
      }
      spiritSupports.push({
        name,
        skillId: readOptionalString(item, "skill_id") ?? "",
        spiritCost: readOptionalNumber(item, "spirit_cost") ?? 0,
        zhCn: readOptionalString(item, "zh_cn") ?? "",
      });
    }
  }

  return {
    version: readOptionalString(raw, "version") ?? "0.5.5",
    runes,
    socketBoundNames,
    emotions,
    instills,
    goldRespecPrices,
    spiritSupports,
  };
}

function parseGemsFromWegamePayload(raw: unknown): readonly CatalogGemEntry[] {
  if (!isRecord(raw) || !Array.isArray(raw.gems)) {
    return [];
  }
  const out: CatalogGemEntry[] = [];
  for (const row of raw.gems) {
    if (!Array.isArray(row) || row.length < 8) {
      continue;
    }
    const name = typeof row[0] === "string" ? row[0] : "";
    if (name.length === 0) {
      continue;
    }
    out.push({
      name,
      isSupport: Boolean(row[1]),
      gemId: typeof row[2] === "string" ? row[2] : "",
      skillId: typeof row[3] === "string" ? row[3] : "",
      variantId: typeof row[4] === "string" ? row[4] : "",
      isItemGranted: Boolean(row[5]),
      zhCn: typeof row[6] === "string" ? row[6] : "",
      zhTw: typeof row[7] === "string" ? row[7] : "",
    });
  }
  return out;
}

function parseModsViewSummary(raw: unknown): readonly ModPoolSummaryEntry[] {
  if (!isRecord(raw) || !isRecord(raw.classes)) {
    return [];
  }
  const out: ModPoolSummaryEntry[] = [];
  for (const [slug, clsVal] of Object.entries(raw.classes)) {
    if (!isRecord(clsVal) || !isRecord(clsVal.pools)) {
      continue;
    }
    const normal = clsVal.pools.normal;
    if (!Array.isArray(normal)) {
      continue;
    }
    for (const row of normal) {
      if (!isRecord(row)) {
        continue;
      }
      const modId = readOptionalString(row, "mod_id") ?? "";
      if (modId.length === 0) {
        continue;
      }
      const genType = readOptionalNumber(row, "gen_type_id");
      const families = readStringArray(row, "families");
      out.push({
        modId,
        name: readOptionalString(row, "name") ?? modId,
        affix:
          readOptionalString(row, "affix") ??
          (genType === 1 ? "Prefix" : genType === 2 ? "Suffix" : ""),
        group: readOptionalString(row, "group") ?? families[0] ?? "",
        ilvl: readOptionalNumber(row, "level") ?? readOptionalNumber(row, "ilvl") ?? 1,
        weight: readOptionalNumber(row, "drop_chance") ?? readOptionalNumber(row, "weight") ?? 0,
        text:
          readOptionalString(row, "stat_text") ??
          readOptionalString(row, "text") ??
          readOptionalString(row, "stat") ??
          "",
        itemClassSlug: slug,
      });
    }
  }
  return out;
}

/**
 * Unified L1 lazy/cached read-only PoE2 game-data store over SSOT `locatePoe2Assets()`.
 */
export class GameDataStore {
  readonly dataDir: string;
  readonly assets: Poe2AssetLocations | null;
  readonly engineDir: string | undefined;
  readonly l10nDir: string | undefined;
  private readonly spectresLuaPath: string | undefined;
  private readonly questRewardsLuaPath: string | undefined;

  private factIndexCache: FactCardIndex | null = null;
  private craftL10nCache: CraftL10nCatalog | null = null;
  private enBasesCache: Readonly<Record<string, string>> | null = null;
  private runeInstillCache: RuneInstillData | null = null;
  private gemsCache: readonly CatalogGemEntry[] | null = null;
  private modSummaryCache: readonly ModPoolSummaryEntry[] | null = null;
  private companionsCache: readonly CompanionRecord[] | null = null;
  private questRewardsCache: readonly QuestRewardRecord[] | null = null;
  private uniquesCache: readonly UniqueItemRecord[] | null = null;

  constructor(options: GameDataStoreOptions = {}) {
    if (options.dataDir !== undefined && options.dataDir.trim().length > 0) {
      this.dataDir = path.resolve(options.dataDir);
      this.assets = null;
    } else {
      const located = locatePoe2Assets({ assetsDir: options.assetsDir });
      this.assets = located;
      this.dataDir = located.dataDir;
    }
    this.engineDir = options.engineDir;
    this.l10nDir = options.l10nDir;
    this.spectresLuaPath = options.spectresLuaPath;
    this.questRewardsLuaPath = options.questRewardsLuaPath;
  }

  getFactCardIndex(): FactCardIndex {
    if (this.factIndexCache !== null) {
      return this.factIndexCache;
    }
    const raw = fs.readFileSync(path.join(this.dataDir, "mechanics_facts.json"), "utf8");
    const cards = parseFactCards(raw);
    this.factIndexCache = buildFactCardIndex(cards);
    return this.factIndexCache;
  }

  getEnBases(): Readonly<Record<string, string>> {
    if (this.enBasesCache !== null) {
      return this.enBasesCache;
    }
    const out: Record<string, string> = {};
    const filePath = path.join(this.dataDir, "poe2_en_bases.json.gz");
    if (fs.existsSync(filePath)) {
      const raw = readJsonFileSync(filePath);
      if (isRecord(raw)) {
        for (const [k, v] of Object.entries(raw)) {
          if (typeof v === "string") {
            out[k] = v;
          }
        }
      }
    }
    // #34-B6: Always include all 8 Tablet bases & 7 Relic bases.
    for (const t of TABLET_BASES) {
      out[t.canonicalEn] = t.slug;
    }
    for (const r of RELIC_BASES) {
      out[r.canonicalEn] = r.slug;
    }
    this.enBasesCache = out;
    return out;
  }

  getCraftL10n(): CraftL10nCatalog {
    if (this.craftL10nCache !== null) {
      return this.craftL10nCache;
    }
    const baseToSlug: Record<string, string> = { ...this.getEnBases() };
    const zhToBase: Record<string, string> = {};
    const zhStatTemplates: Record<string, string> = {};
    let version = "0.5.5";

    const filePath = path.join(this.dataDir, "poe2_craft_l10n.json.gz");
    if (fs.existsSync(filePath)) {
      const raw = readJsonFileSync(filePath);
      if (isRecord(raw)) {
        version = readOptionalString(raw, "version") ?? version;
        if (isRecord(raw.base_to_slug)) {
          for (const [k, v] of Object.entries(raw.base_to_slug)) {
            if (typeof v === "string") {
              baseToSlug[k] = v;
            }
          }
        }
        if (isRecord(raw.zh_to_base)) {
          for (const [k, v] of Object.entries(raw.zh_to_base)) {
            if (typeof v === "string") {
              zhToBase[k] = v;
            }
          }
        }
        if (isRecord(raw.zh_stat_templates)) {
          for (const [k, v] of Object.entries(raw.zh_stat_templates)) {
            if (typeof v === "string") {
              zhStatTemplates[k] = v;
            }
          }
        }
      }
    }
    // #34-B6 overlay: ensure all 8 Tablet bases & 7 Relic bases tri-realm names resolve.
    for (const [zh, en] of Object.entries(buildTabletRelicZhToEnMap())) {
      zhToBase[zh] = en;
      zhToBase[foldHan(zh)] = en;
    }
    this.craftL10nCache = { version, baseToSlug, zhToBase, zhStatTemplates };
    return this.craftL10nCache;
  }

  getRuneInstillData(): RuneInstillData {
    if (this.runeInstillCache !== null) {
      return this.runeInstillCache;
    }
    const filePath = path.join(this.dataDir, "rune_instill_catalog.json.gz");
    this.runeInstillCache = fs.existsSync(filePath)
      ? parseRuneInstillJson(readJsonFileSync(filePath))
      : parseRuneInstillJson({});
    return this.runeInstillCache;
  }

  getGems(): readonly CatalogGemEntry[] {
    if (this.gemsCache !== null) {
      return this.gemsCache;
    }
    const filePath = path.join(this.dataDir, "wegame_runes_gems.json.gz");
    this.gemsCache = fs.existsSync(filePath)
      ? parseGemsFromWegamePayload(readJsonFileSync(filePath))
      : [];
    return this.gemsCache;
  }

  getModSummaries(): readonly ModPoolSummaryEntry[] {
    if (this.modSummaryCache !== null) {
      return this.modSummaryCache;
    }
    const filePath = path.join(this.dataDir, "modsview_weights.json.gz");
    this.modSummaryCache = fs.existsSync(filePath)
      ? parseModsViewSummary(readJsonFileSync(filePath))
      : [];
    return this.modSummaryCache;
  }

  getCompanions(): readonly CompanionRecord[] {
    if (this.companionsCache !== null) {
      return this.companionsCache;
    }
    const candidates: string[] = [];
    if (this.spectresLuaPath !== undefined) {
      candidates.push(this.spectresLuaPath);
    }
    if (this.engineDir !== undefined) {
      candidates.push(path.join(resolveGameDir(this.engineDir), "Data", "Spectres.lua"));
    }
    for (const cand of candidates) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        const parsed = parseSpectresLuaText(fs.readFileSync(cand, "utf8"));
        if (parsed.length > 0) {
          this.companionsCache = parsed;
          return parsed;
        }
      }
    }
    this.companionsCache = [];
    return this.companionsCache;
  }

  getQuestRewards(): readonly QuestRewardRecord[] {
    if (this.questRewardsCache !== null) {
      return this.questRewardsCache;
    }
    const candidates: string[] = [];
    if (this.questRewardsLuaPath !== undefined) {
      candidates.push(this.questRewardsLuaPath);
    }
    if (this.engineDir !== undefined) {
      candidates.push(path.join(resolveGameDir(this.engineDir), "Data", "QuestRewards.lua"));
    }
    for (const cand of candidates) {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
        const parsed = parseQuestRewardsLuaText(fs.readFileSync(cand, "utf8"));
        if (parsed.length > 0) {
          this.questRewardsCache = parsed;
          return parsed;
        }
      }
    }
    this.questRewardsCache = [];
    return this.questRewardsCache;
  }

  getUniques(): readonly UniqueItemRecord[] {
    if (this.uniquesCache !== null) {
      return this.uniquesCache;
    }
    const out: UniqueItemRecord[] = TABLET_UNIQUES.map((u) => ({
      name: u.canonicalEn,
      baseType: u.canonicalBase,
      itemClass: "Tablet",
      mods: [u.riskNote],
    }));

    if (this.engineDir !== undefined) {
      const uniquesDir = path.join(resolveGameDir(this.engineDir), "Data", "Uniques");
      if (fs.existsSync(uniquesDir) && fs.statSync(uniquesDir).isDirectory()) {
        const files = fs
          .readdirSync(uniquesDir)
          .filter((f) => f.endsWith(".lua"))
          .sort();
        for (const f of files) {
          const itemClass = f.replace(/\.lua$/i, "");
          const parsed = parseUniquesLuaText(
            fs.readFileSync(path.join(uniquesDir, f), "utf8"),
            itemClass,
          );
          out.push(...parsed);
        }
      }
    }
    this.uniquesCache = out;
    return out;
  }

  resolveLocalizedStatWithFallback(
    statId: string,
    realm: Trade2Realm,
    localizedById: ReadonlyMap<string, string>,
    englishById: ReadonlyMap<string, string>,
    missingReport: MissingTranslationEntry[],
  ): string {
    const local = localizedById.get(statId);
    if (local !== undefined && local.trim().length > 0) {
      return local;
    }
    const en = englishById.get(statId) ?? statId;
    if (realm !== "intl") {
      missingReport.push({ kind: "stat", idOrKey: statId, realm, fallbackEn: en });
    }
    return en;
  }

  resolveBaseName(rawName: string): { readonly canonicalEn: string; readonly slug: string } | null {
    const trimmed = rawName.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const l10n = this.getCraftL10n();
    const directSlug = l10n.baseToSlug[trimmed];
    if (directSlug !== undefined) {
      return { canonicalEn: trimmed, slug: directSlug };
    }
    const zhEn = l10n.zhToBase[trimmed] ?? l10n.zhToBase[foldHan(trimmed)];
    if (zhEn !== undefined) {
      return { canonicalEn: zhEn, slug: l10n.baseToSlug[zhEn] ?? "" };
    }
    const norm = normalizeLookupKey(trimmed);
    for (const [enName, slug] of Object.entries(l10n.baseToSlug)) {
      if (normalizeLookupKey(enName) === norm) {
        return { canonicalEn: enName, slug };
      }
    }
    return null;
  }
}

const STORE_CACHE = new Map<string, GameDataStore>();

export function getGameDataStore(options: GameDataStoreOptions = {}): GameDataStore {
  const key = JSON.stringify([
    options.assetsDir ?? "",
    options.dataDir ?? "",
    options.engineDir ?? "",
    options.l10nDir ?? "",
    options.spectresLuaPath ?? "",
    options.questRewardsLuaPath ?? "",
  ]);
  const existing = STORE_CACHE.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const created = new GameDataStore(options);
  STORE_CACHE.set(key, created);
  return created;
}

export function clearGameDataStoreCache(): void {
  STORE_CACHE.clear();
}
