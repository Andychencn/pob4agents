// SPDX-License-Identifier: GPL-3.0-only
export interface CompanionRecord {
  readonly id: string;
  readonly name: string;
  readonly spiritCost: number;
  readonly lifeMultiplier: number;
  readonly damageMultiplier: number;
  readonly attackTime: number;
  readonly areas: readonly string[];
  readonly skills: readonly string[];
  readonly tameable: boolean;
  readonly bindable: boolean;
  readonly monsterCategory: string;
}

export interface QuestRewardRecord {
  readonly id: string;
  readonly act: string;
  readonly area: string;
  readonly type: string;
  readonly reward: string;
  readonly configKey: string | null;
  readonly hasOptions: boolean;
  readonly isPermanent: boolean;
}

export interface UniqueItemRecord {
  readonly name: string;
  readonly baseType: string;
  readonly itemClass: string;
  readonly league?: string | undefined;
  readonly source?: string | undefined;
  readonly mods: readonly string[];
}

function findMatchingBrace(source: string, openIdx: number): number {
  let depth = 0;
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  for (let i = openIdx; i < source.length; i += 1) {
    const ch = source[i];
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

function matchLuaStringField(block: string, field: string): string | undefined {
  const re = new RegExp(`(?:\\[\\s*"${field}"\\s*\\]|\\b${field}\\b)\\s*=\\s*"([^"]*)"`);
  const m = re.exec(block);
  return m?.[1];
}

function matchLuaNumberField(block: string, field: string): number | undefined {
  const re = new RegExp(`(?:\\[\\s*"${field}"\\s*\\]|\\b${field}\\b)\\s*=\\s*(-?\\d+(?:\\.\\d+)?)`);
  const m = re.exec(block);
  if (m?.[1] === undefined) {
    return undefined;
  }
  const num = Number(m[1]);
  return Number.isFinite(num) ? num : undefined;
}

function matchLuaBoolField(block: string, field: string): boolean | undefined {
  const re = new RegExp(`(?:\\[\\s*"${field}"\\s*\\]|\\b${field}\\b)\\s*=\\s*(true|false)\\b`);
  const m = re.exec(block);
  if (m?.[1] === "true") {
    return true;
  }
  if (m?.[1] === "false") {
    return false;
  }
  return undefined;
}

function matchLuaStringListField(block: string, field: string): string[] {
  const re = new RegExp(`(?:\\[\\s*"${field}"\\s*\\]|\\b${field}\\b)\\s*=\\s*\\{`);
  const m = re.exec(block);
  if (m === null) {
    return [];
  }
  const openIdx = m.index + m[0].length - 1;
  const closeIdx = findMatchingBrace(block, openIdx);
  if (closeIdx <= openIdx) {
    return [];
  }
  const body = block.slice(openIdx + 1, closeIdx);
  const out: string[] = [];
  const strRe = /"([^"]+)"/g;
  let sm = strRe.exec(body);
  while (sm !== null) {
    if (sm[1] !== undefined) {
      out.push(sm[1]);
    }
    sm = strRe.exec(body);
  }
  return out;
}

/**
 * Pure parser for PoB2 `Data/Spectres.lua` (`#20` Tame Beast & Bind Spectre lookup).
 * Supports both `minions["Metadata/..."] = { ... }` and `return { ["Metadata/..."] = { ... } }`.
 * Strictly factual fields only — NEVER fabricates random rare aura scores (obeys R-05).
 */
export function parseSpectresLuaText(source: string): CompanionRecord[] {
  const out: CompanionRecord[] = [];
  const entryRe = /(?:minions\s*)?\[\s*"([^"]+)"\s*\]\s*=\s*\{/g;
  let pos = 0;

  while (pos < source.length) {
    entryRe.lastIndex = pos;
    const match = entryRe.exec(source);
    if (match === null || match[1] === undefined) {
      break;
    }
    const id = match[1];
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingBrace(source, openIdx);
    if (closeIdx <= openIdx) {
      break;
    }
    const block = source.slice(openIdx + 1, closeIdx);
    const name = matchLuaStringField(block, "name") ?? "";
    const spiritCost =
      matchLuaNumberField(block, "spiritCost") ??
      matchLuaNumberField(block, "spectreReservation") ??
      matchLuaNumberField(block, "reservation") ??
      matchLuaNumberField(block, "cost");

    if (name.length > 0 && spiritCost !== undefined) {
      const category = matchLuaStringField(block, "monsterCategory") ?? "";
      const catLow = category.toLowerCase();
      const areas = [
        ...matchLuaStringListField(block, "areas"),
        ...matchLuaStringListField(block, "spawnAreas"),
        ...matchLuaStringListField(block, "areaList"),
      ];
      const skills = [
        ...matchLuaStringListField(block, "skillList"),
        ...matchLuaStringListField(block, "skills"),
      ];
      const tameable =
        matchLuaBoolField(block, "tameable") ??
        matchLuaBoolField(block, "isBeast") ??
        catLow.includes("beast");
      const bindable = matchLuaBoolField(block, "bindable") ?? true;

      out.push({
        id,
        name,
        spiritCost,
        lifeMultiplier: matchLuaNumberField(block, "life") ?? 1,
        damageMultiplier: matchLuaNumberField(block, "damage") ?? 1,
        attackTime: matchLuaNumberField(block, "attackTime") ?? 1,
        areas: [...new Set(areas)].sort(),
        skills: [...new Set(skills)],
        tameable,
        bindable,
        monsterCategory: category || (tameable ? "Beast" : "Monster"),
      });
    }
    pos = closeIdx + 1;
  }

  out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return out;
}

/**
 * Pure parser for PoB2 `Data/QuestRewards.lua` (supports 0.5.5 Acts 1-4 + Interludes & 1.0 Acts 5-6).
 */
export function parseQuestRewardsLuaText(source: string): QuestRewardRecord[] {
  const retIdx = source.indexOf("return");
  const openIdx = source.indexOf("{", Math.max(0, retIdx));
  if (openIdx < 0) {
    return [];
  }
  const closeIdx = findMatchingBrace(source, openIdx);
  if (closeIdx <= openIdx) {
    return [];
  }
  const body = source.slice(openIdx + 1, closeIdx);
  const out: QuestRewardRecord[] = [];
  let idx = 0;
  let pos = 0;

  while (pos < body.length) {
    const nextOpen = body.indexOf("{", pos);
    if (nextOpen < 0) {
      break;
    }
    const nextClose = findMatchingBrace(body, nextOpen);
    if (nextClose <= nextOpen) {
      break;
    }
    const block = body.slice(nextOpen + 1, nextClose);
    const actStr =
      matchLuaStringField(block, "Act") ??
      matchLuaStringField(block, "act") ??
      String(matchLuaNumberField(block, "Act") ?? matchLuaNumberField(block, "act") ?? "");
    const area = matchLuaStringField(block, "Area") ?? matchLuaStringField(block, "area") ?? "";
    const type = matchLuaStringField(block, "Type") ?? matchLuaStringField(block, "type") ?? "";
    const reward =
      matchLuaStringField(block, "Stat") ??
      matchLuaStringField(block, "Reward") ??
      matchLuaStringField(block, "reward") ??
      "";
    const useConfig = matchLuaBoolField(block, "useConfig") ?? false;
    const hasOptions = /(?:\[\s*"Options"\s*\]|\bOptions\b)\s*=\s*\{/.test(block);
    const isPermanent = matchLuaBoolField(block, "Permanent") ?? true;

    if (actStr.length > 0 && area.length > 0) {
      const actPrefix = actStr.startsWith("Act") ? actStr : `Act${actStr}`;
      const configKey = useConfig && type.length > 0 ? `quest${actPrefix}${type}${area}` : null;
      out.push({
        id: `${actStr}:${area}:${type || String(idx)}`,
        act: actStr,
        area,
        type: type || "Reward",
        reward,
        configKey,
        hasOptions,
        isPermanent,
      });
      idx += 1;
    }
    pos = nextClose + 1;
  }

  return out;
}

/**
 * Pure parser for PoB2 `Data/Uniques/*.lua` (`return { [[ ... ]], [[ ... ]] }`).
 */
export function parseUniquesLuaText(source: string, itemClassHint = "Unknown"): UniqueItemRecord[] {
  const out: UniqueItemRecord[] = [];
  const blockRe = /\[\[([\s\S]*?)\]\]/g;
  let m = blockRe.exec(source);
  while (m !== null) {
    const raw = m[1] ?? "";
    const lines = raw
      .split(/\r?\n/)
      .map((ln) => ln.trim())
      .filter((ln) => ln.length > 0 && !/^Rarity:/i.test(ln));
    const name = lines[0] ?? "";
    const baseType = lines[1] ?? "";
    if (name.length > 0 && baseType.length > 0) {
      let league: string | undefined;
      let sourceRef: string | undefined;
      const mods: string[] = [];
      for (const ln of lines.slice(2)) {
        if (ln.startsWith("League:")) {
          league = ln.slice("League:".length).trim();
        } else if (ln.startsWith("Source:")) {
          sourceRef = ln.slice("Source:".length).trim();
        } else if (
          !ln.startsWith("Variant:") &&
          !ln.startsWith("Selected Variant:") &&
          !ln.startsWith("Implicits:") &&
          !ln.startsWith("Requires ") &&
          !ln.startsWith("LevelReq:") &&
          !ln.startsWith("Sockets:")
        ) {
          mods.push(ln);
        }
      }
      out.push({
        name,
        baseType,
        itemClass: itemClassHint,
        ...(league !== undefined && league.length > 0 ? { league } : {}),
        ...(sourceRef !== undefined && sourceRef.length > 0 ? { source: sourceRef } : {}),
        mods,
      });
    }
    m = blockRe.exec(source);
  }
  return out;
}
