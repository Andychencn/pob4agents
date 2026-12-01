// SPDX-License-Identifier: GPL-3.0-only
import {
  isLuaTable,
  type LuaTableValue,
  type LuaValue,
  luaBoolean,
  luaNumber,
  luaString,
  luaStringArray,
  luaTrueTagKeys,
  parseLuaIndexedTable,
  parseLuaReturnTable,
} from "./lua_reader.js";
import {
  type Pob2BaseItem,
  Pob2BaseItemSchema,
  type Pob2Essence,
  Pob2EssenceSchema,
  type Pob2Gem,
  type Pob2GemKind,
  Pob2GemSchema,
  type Pob2QuestReward,
  Pob2QuestRewardSchema,
  type Pob2Rune,
  type Pob2RuneKind,
  Pob2RuneSchema,
  type Pob2Spectre,
  Pob2SpectreSchema,
  type Pob2UniqueItem,
  Pob2UniqueItemSchema,
  parseWithSchema,
} from "./schemas.js";

export const POE1_DORMANT_CURRENCY_BLACKLIST: ReadonlySet<string> = new Set([
  "Orb of Scouring",
  "Orb of Alteration",
  "Orb of Regret",
  "Orb of Fusing",
  "Jeweller's Orb",
  "Chromatic Orb",
  "Blessed Orb",
  "Cartographer's Chisel",
  "Orb of Horizons",
  "Harbinger's Orb",
  "Ancient Orb",
  "Orb of Binding",
  "Enkindling Orb",
  "Instilling Orb",
  "Veiled Chaos Orb",
  "Awakener's Orb",
  "Maven's Orb",
  "Sacred Orb",
  "Hinekora's Lock",
  "Essence of Horror",
  "Essence of Delirium",
  "Essence of Hysteria",
  "Essence of Insanity",
  "Remnant of Corruption",
  "Homogenising Omen",
  "Omen of Homogenising",
  "Recombinator",
]);

const POE1_DORMANT_PREFIX_RE = /^(?:Tainted |Awakened Sextant|Eldritch (?:Ember|Ichor))/i;

export function isPoE1DormantCurrency(name: string): boolean {
  const trimmed = name.trim();
  if (POE1_DORMANT_CURRENCY_BLACKLIST.has(trimmed)) {
    return true;
  }
  return POE1_DORMANT_PREFIX_RE.test(trimmed);
}

export interface TierRankedItem<T> {
  readonly item: T;
  readonly rawTier: number;
  readonly displayTier: number;
}

/**
 * Reverse-maps raw ascending internal tier numbers (1 = lowest, N = highest)
 * into PoE2 player-facing `display_tier` ordering (1 = T1 best, N = lowest).
 */
export function computeDisplayTiers<T>(
  items: readonly T[],
  getRawTier: (item: T) => number,
): TierRankedItem<T>[] {
  const distinctAscending = [...new Set(items.map((item) => getRawTier(item)))].sort(
    (a, b) => a - b,
  );
  const rankMap = new Map<number, number>();
  const totalTiers = distinctAscending.length;
  for (let i = 0; i < totalTiers; i += 1) {
    const raw = distinctAscending[i];
    if (raw !== undefined) {
      rankMap.set(raw, totalTiers - i);
    }
  }
  return items
    .map((item) => {
      const rawTier = getRawTier(item);
      const displayTier = rankMap.get(rawTier) ?? 1;
      return { item, rawTier, displayTier };
    })
    .sort((a, b) => a.displayTier - b.displayTier);
}

function deriveBaseSlug(
  type: string,
  subType: string | undefined,
  tags: readonly string[],
): string {
  const typeToken = type.trim().replace(/\s+/g, "_");
  const pluralized =
    typeToken.endsWith("s") || typeToken.endsWith("Staff") || typeToken.endsWith("Focus")
      ? typeToken
      : `${typeToken}s`;
  if (subType !== undefined && subType.length > 0) {
    const attrParts: string[] = [];
    const lowerSub = subType.toLowerCase();
    if (lowerSub.includes("armour") || tags.includes("str_armour")) {
      attrParts.push("str");
    }
    if (lowerSub.includes("evasion") || tags.includes("dex_armour")) {
      attrParts.push("dex");
    }
    if (lowerSub.includes("energy shield") || tags.includes("int_armour")) {
      attrParts.push("int");
    }
    if (attrParts.length > 0) {
      return `${pluralized}_${attrParts.join("_")}`;
    }
  }
  return pluralized;
}

function extractEntriesMap(source: string, indexedVar: string): Readonly<Record<string, LuaValue>> {
  const indexed = parseLuaIndexedTable(source, indexedVar);
  if (Object.keys(indexed).length > 0) {
    return indexed;
  }
  return parseLuaReturnTable(source).entries;
}

export function parseBasesLua(source: string): Pob2BaseItem[] {
  const rawMap = extractEntriesMap(source, "itemBases");
  const out: Pob2BaseItem[] = [];

  for (const [name, rawVal] of Object.entries(rawMap)) {
    if (!isLuaTable(rawVal)) {
      throw new Error(`Invalid Bases.lua entry '${name}': expected Lua table`);
    }
    const e = rawVal.entries;
    const type = luaString(e.type) ?? "";
    const subType = luaString(e.subType);
    const implicit = luaString(e.implicit);
    const socketLimit = luaNumber(e.socketLimit);
    const tags = luaTrueTagKeys(e.tags);
    const rawReq = isLuaTable(e.req) ? e.req.entries : null;
    const reqObj =
      rawReq !== null
        ? {
            ...(luaNumber(rawReq.level) !== undefined ? { level: luaNumber(rawReq.level) } : {}),
            ...(luaNumber(rawReq.str) !== undefined ? { str: luaNumber(rawReq.str) } : {}),
            ...(luaNumber(rawReq.dex) !== undefined ? { dex: luaNumber(rawReq.dex) } : {}),
            ...(luaNumber(rawReq.int) !== undefined ? { int: luaNumber(rawReq.int) } : {}),
          }
        : undefined;

    const baseSlug = luaString(e.baseSlug) ?? deriveBaseSlug(type, subType, tags);
    const parsed = parseWithSchema(
      Pob2BaseItemSchema,
      {
        name,
        type,
        baseSlug,
        tags,
        ...(subType !== undefined ? { subType } : {}),
        ...(implicit !== undefined ? { implicit } : {}),
        ...(socketLimit !== undefined ? { socketLimit } : {}),
        ...(reqObj !== undefined && Object.keys(reqObj).length > 0 ? { req: reqObj } : {}),
      },
      `Bases.lua[${name}]`,
    );
    out.push(parsed);
  }

  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export function parseUniquesLua(source: string, itemClassHint = "Unknown"): Pob2UniqueItem[] {
  const tbl = parseLuaReturnTable(source);
  const out: Pob2UniqueItem[] = [];

  for (let i = 0; i < tbl.array.length; i += 1) {
    const rawBlock = tbl.array[i];
    if (typeof rawBlock !== "string") {
      throw new Error(`Invalid Uniques.lua entry at index ${i}: expected string block`);
    }
    const lines = rawBlock
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const nonRarity = lines.filter((l) => !/^Rarity:/i.test(l));
    const name = nonRarity[0] ?? "";
    const baseType = nonRarity[1] ?? "";
    let league: string | undefined;
    let sourceStr: string | undefined;
    let variantCount = 0;
    const mods: string[] = [];

    for (const line of nonRarity.slice(2)) {
      if (line.startsWith("League:")) {
        league = line.slice("League:".length).trim();
      } else if (line.startsWith("Source:")) {
        sourceStr = line.slice("Source:".length).trim();
      } else if (line.startsWith("Variant:")) {
        variantCount += 1;
      } else if (
        !line.startsWith("Selected Variant:") &&
        !line.startsWith("Implicits:") &&
        !line.startsWith("Requires ") &&
        !line.startsWith("LevelReq:") &&
        !line.startsWith("Sockets:")
      ) {
        mods.push(line);
      }
    }

    const parsed = parseWithSchema(
      Pob2UniqueItemSchema,
      {
        name,
        baseType,
        itemClass: itemClassHint,
        variantCount: Math.max(1, variantCount),
        mods,
        ...(league !== undefined && league.length > 0 ? { league } : {}),
        ...(sourceStr !== undefined && sourceStr.length > 0 ? { source: sourceStr } : {}),
      },
      `Uniques.lua[${name || String(i)}]`,
    );
    out.push(parsed);
  }

  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

function classifyGemKind(tags: readonly string[], spiritCost: number | undefined): Pob2GemKind {
  if (tags.includes("support")) {
    return "Support";
  }
  if (tags.includes("meta") || tags.includes("trigger")) {
    return "Meta";
  }
  if (tags.includes("persistent") || tags.includes("buff") || (spiritCost ?? 0) > 0) {
    return "Spirit";
  }
  return "Active";
}

export function parseGemsLua(source: string): Pob2Gem[] {
  const tbl = parseLuaReturnTable(source);
  const out: Pob2Gem[] = [];

  for (const [id, rawVal] of Object.entries(tbl.entries)) {
    if (!isLuaTable(rawVal)) {
      throw new Error(`Invalid Gems.lua entry '${id}': expected Lua table`);
    }
    const e = rawVal.entries;
    const tags = luaTrueTagKeys(e.tags);
    const spiritCost = luaNumber(e.spiritCost) ?? luaNumber(e.spiritReservation);
    const gemKind = classifyGemKind(tags, spiritCost);
    const isSupport = gemKind === "Support";
    const isLineage = luaBoolean(e.isLineage) ?? tags.includes("lineage");
    const gemFamily = luaString(e.gemFamily);

    const parsed = parseWithSchema(
      Pob2GemSchema,
      {
        id,
        name: luaString(e.name) ?? "",
        gameId: luaString(e.gameId) ?? id,
        variantId: luaString(e.variantId) ?? luaString(e.grantedEffectId) ?? id,
        grantedEffectId: luaString(e.grantedEffectId) ?? "",
        gemKind,
        isSupport,
        isLineage,
        tags,
        naturalMaxLevel: luaNumber(e.naturalMaxLevel) ?? 20,
        reqStr: luaNumber(e.reqStr) ?? 0,
        reqDex: luaNumber(e.reqDex) ?? 0,
        reqInt: luaNumber(e.reqInt) ?? 0,
        ...(gemFamily !== undefined ? { gemFamily } : {}),
        ...(spiritCost !== undefined ? { spiritCost } : {}),
      },
      `Gems.lua[${id}]`,
    );
    out.push(parsed);
  }

  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

export interface ParsedEssencesResult {
  readonly essences: readonly Pob2Essence[];
  readonly skippedDormant: readonly string[];
}

export function parseEssencesLua(source: string): ParsedEssencesResult {
  const tbl = parseLuaReturnTable(source);
  const rawItems: Array<{
    id: string;
    name: string;
    rawTier: number;
    essenceType: string;
    modsBySlot: Record<string, string>;
  }> = [];
  const skippedDormant: string[] = [];

  for (const [id, rawVal] of Object.entries(tbl.entries)) {
    if (!isLuaTable(rawVal)) {
      throw new Error(`Invalid Essences.lua entry '${id}': expected Lua table`);
    }
    const e = rawVal.entries;
    const name = luaString(e.name) ?? "";
    if (isPoE1DormantCurrency(name)) {
      skippedDormant.push(name);
      continue;
    }
    const rawTier = luaNumber(e.tier) ?? luaNumber(e.typeTier) ?? 1;
    const essenceType = luaString(e.type) ?? luaString(e.essenceType) ?? "General";
    const modsBySlot: Record<string, string> = {};
    if (isLuaTable(e.mods)) {
      for (const [slot, modVal] of Object.entries(e.mods.entries)) {
        if (typeof modVal === "string") {
          modsBySlot[slot] = modVal;
        }
      }
    }
    rawItems.push({ id, name, rawTier, essenceType, modsBySlot });
  }

  const ranked = computeDisplayTiers(rawItems, (item) => item.rawTier);
  const essences = ranked.map(({ item, displayTier }) =>
    parseWithSchema(
      Pob2EssenceSchema,
      {
        id: item.id,
        name: item.name,
        rawTier: item.rawTier,
        displayTier,
        essenceType: item.essenceType,
        modsBySlot: item.modsBySlot,
      },
      `Essences.lua[${item.name || item.id}]`,
    ),
  );

  skippedDormant.sort();
  return { essences, skippedDormant };
}

function classifyRuneKind(name: string, explicitKind: string | undefined): Pob2RuneKind {
  const hay = `${explicitKind ?? ""} ${name}`.toLowerCase();
  if (hay.includes("soul core") || hay.includes("soulcore")) {
    return "SoulCore";
  }
  if (hay.includes("idol")) {
    return "Idol";
  }
  if (hay.includes("talisman")) {
    return "Talisman";
  }
  return "Rune";
}

export function parseModRunesLua(source: string): Pob2Rune[] {
  const tbl = parseLuaReturnTable(source);
  const out: Pob2Rune[] = [];

  for (const [key, rawVal] of Object.entries(tbl.entries)) {
    if (!isLuaTable(rawVal)) {
      throw new Error(`Invalid ModRunes.lua entry '${key}': expected Lua table`);
    }
    const e = rawVal.entries;
    const name = luaString(e.name) ?? key;
    const kind = classifyRuneKind(name, luaString(e.kind) ?? luaString(e.type));
    const reqLevel = luaNumber(e.reqLevel) ?? luaNumber(e.level) ?? 0;
    const isSocketBound = luaBoolean(e.isSocketBound) ?? luaBoolean(e.socketBound) ?? false;
    const slots: Record<string, string[]> = {};

    const slotSource: LuaTableValue = isLuaTable(e.slots) ? e.slots : rawVal;
    for (const [slotName, slotVal] of Object.entries(slotSource.entries)) {
      if (
        slotSource === rawVal &&
        (slotName === "name" ||
          slotName === "kind" ||
          slotName === "type" ||
          slotName === "reqLevel" ||
          slotName === "level" ||
          slotName === "isSocketBound" ||
          slotName === "socketBound")
      ) {
        continue;
      }
      if (isLuaTable(slotVal)) {
        const lines = luaStringArray(slotVal);
        if (lines.length > 0) {
          slots[slotName] = lines;
        }
      } else if (typeof slotVal === "string" && slotVal.length > 0) {
        slots[slotName] = [slotVal];
      }
    }

    out.push(
      parseWithSchema(
        Pob2RuneSchema,
        { id: key, name, kind, reqLevel, isSocketBound, slots },
        `ModRunes.lua[${name}]`,
      ),
    );
  }

  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

function parseActNumber(raw: LuaValue | string | undefined): number {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw === "string") {
    const match = /(\d+)/.exec(raw);
    if (match?.[1] !== undefined) {
      return Number.parseInt(match[1], 10);
    }
  }
  return 0;
}

function inferRewardType(rewardText: string): string {
  const lower = rewardText.toLowerCase();
  if (lower.includes("spirit")) {
    return "Spirit";
  }
  if (lower.includes("passive") || lower.includes("skill point")) {
    return "Passive";
  }
  if (lower.includes("resistance")) {
    return "Resistance";
  }
  if (lower.includes("life") || lower.includes("mana")) {
    return "LifeMana";
  }
  return "Attribute";
}

function buildQuestRewardRow(
  entries: Readonly<Record<string, LuaValue>>,
  fallbackAct: number,
  fallbackType: string | undefined,
  fallbackArea: string | undefined,
  formatVersion: "legacy" | "act_type_area_1_0",
  indexHint: string,
): Pob2QuestReward {
  const act = parseActNumber(entries.Act ?? entries.act ?? fallbackAct);
  const area = luaString(entries.Area) ?? luaString(entries.area) ?? fallbackArea ?? "";
  const reward = luaString(entries.Reward) ?? luaString(entries.reward) ?? "";
  const quest = luaString(entries.Quest) ?? luaString(entries.quest) ?? area;
  const rewardType =
    luaString(entries.Type) ?? luaString(entries.type) ?? fallbackType ?? inferRewardType(reward);
  const stat = luaString(entries.Stat) ?? luaString(entries.stat);
  const amount = luaNumber(entries.Amount) ?? luaNumber(entries.amount);
  const isPermanent = luaBoolean(entries.Permanent) ?? luaBoolean(entries.permanent) ?? true;
  const id = luaString(entries.id) ?? `act${act}:${rewardType}:${area}:${quest}`;

  return parseWithSchema(
    Pob2QuestRewardSchema,
    {
      id,
      act,
      rewardType,
      area,
      quest,
      reward,
      isPermanent,
      formatVersion,
      ...(stat !== undefined ? { stat } : {}),
      ...(amount !== undefined ? { amount } : {}),
    },
    `QuestRewards.lua[${indexHint}]`,
  );
}

export function parseQuestRewardsLua(source: string): Pob2QuestReward[] {
  const tbl = parseLuaReturnTable(source);
  const out: Pob2QuestReward[] = [];

  // Array of flat rows (supports both legacy lowercase and 1.0 Act+Type+Area format)
  for (let i = 0; i < tbl.array.length; i += 1) {
    const row = tbl.array[i];
    if (!isLuaTable(row)) {
      throw new Error(`Invalid QuestRewards.lua array row at index ${i}`);
    }
    const has10Shape =
      row.entries.Act !== undefined ||
      row.entries.Type !== undefined ||
      row.entries.Area !== undefined;
    out.push(
      buildQuestRewardRow(
        row.entries,
        0,
        undefined,
        undefined,
        has10Shape ? "act_type_area_1_0" : "legacy",
        `row#${i}`,
      ),
    );
  }

  // Nested 1.0 Acts 1-6 Act -> Type -> Area table format
  for (const [actKey, actVal] of Object.entries(tbl.entries)) {
    const actNum = parseActNumber(actKey);
    if (!isLuaTable(actVal)) {
      continue;
    }
    for (const [typeKey, typeVal] of Object.entries(actVal.entries)) {
      if (!isLuaTable(typeVal)) {
        continue;
      }
      for (const [areaKey, areaVal] of Object.entries(typeVal.entries)) {
        if (!isLuaTable(areaVal)) {
          continue;
        }
        if (areaVal.array.length > 0) {
          for (let j = 0; j < areaVal.array.length; j += 1) {
            const sub = areaVal.array[j];
            if (isLuaTable(sub)) {
              out.push(
                buildQuestRewardRow(
                  sub.entries,
                  actNum,
                  typeKey,
                  areaKey,
                  "act_type_area_1_0",
                  `${actKey}.${typeKey}.${areaKey}#${j}`,
                ),
              );
            }
          }
        } else {
          out.push(
            buildQuestRewardRow(
              areaVal.entries,
              actNum,
              typeKey,
              areaKey,
              "act_type_area_1_0",
              `${actKey}.${typeKey}.${areaKey}`,
            ),
          );
        }
      }
    }
  }

  out.sort((a, b) => a.act - b.act || a.id.localeCompare(b.id));
  return out;
}

export function parseSpectresLua(source: string): Pob2Spectre[] {
  const rawMap = extractEntriesMap(source, "minions");
  const out: Pob2Spectre[] = [];

  for (const [monsterTypeId, rawVal] of Object.entries(rawMap)) {
    if (!isLuaTable(rawVal)) {
      throw new Error(`Invalid Spectres.lua entry '${monsterTypeId}': expected Lua table`);
    }
    const e = rawVal.entries;
    const spiritCost =
      luaNumber(e.spiritCost) ??
      luaNumber(e.spectreReservation) ??
      luaNumber(e.reservation) ??
      luaNumber(e.cost);
    if (spiritCost === undefined) {
      throw new Error(`Spectres.lua entry '${monsterTypeId}' is missing numeric spiritCost`);
    }

    const areas = [
      ...luaStringArray(e.areas),
      ...luaStringArray(e.spawnAreas),
      ...luaStringArray(e.areaList),
    ];
    const skills = [...luaStringArray(e.skillList), ...luaStringArray(e.skills)];
    const category = (luaString(e.monsterCategory) ?? "").toLowerCase();
    const tameable = luaBoolean(e.tameable) ?? luaBoolean(e.isBeast) ?? category.includes("beast");
    const bindable = luaBoolean(e.bindable) ?? true;

    out.push(
      parseWithSchema(
        Pob2SpectreSchema,
        {
          id: monsterTypeId,
          name: luaString(e.name) ?? "",
          monsterTypeId,
          spiritCost,
          lifeMultiplier: luaNumber(e.life) ?? 1,
          damageMultiplier: luaNumber(e.damage) ?? 1,
          damageSpread: luaNumber(e.damageSpread) ?? 0.2,
          attackTime: luaNumber(e.attackTime) ?? 1,
          areas: [...new Set(areas)].sort(),
          skills: [...new Set(skills)],
          tameable,
          bindable,
        },
        `Spectres.lua[${monsterTypeId}]`,
      ),
    );
  }

  out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return out;
}
