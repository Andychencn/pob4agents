// SPDX-License-Identifier: GPL-3.0-only
import { stripPobColorCodes } from "@pob4agents/core";
import {
  readBoolOr,
  readInteger,
  readRecord,
  readRecordArray,
  readStringArray,
  readStringOr,
} from "./worker_adapter.js";

export {
  type AuditQuestRewardsOptions,
  auditCampaignQuestRewards,
  type CampaignQuestRewardSpec,
  type CampaignQuestRewardsAudit,
  type MissedQuestReward,
  type PermanentQuestCategory,
  type StructuredQuestRewardMetadata,
} from "./audit_quest_rewards.js";

// ============================================================================
// #36 L2 Unparsed Item & Config Mod Scanner
// ============================================================================

export interface UnparsedModEntry {
  readonly source: "item" | "custom_mods";
  readonly slot?: string | undefined;
  readonly itemName?: string | undefined;
  readonly line: string;
  readonly reason: string;
}

export interface UnparsedModsAudit {
  readonly count: number;
  readonly entries: readonly UnparsedModEntry[];
}

const KNOWN_UNPARSED_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bdesecrated\b/i, "Desecrated modifier tag may be unparsed or partially modeled in PoB2."],
  [/\bmeta\s+energy\b/i, "PoE2 Meta Energy trigger scaling is not simulated in PoB2 (R-06)."],
  [
    /\b(?:incursion|vaal)\s+(?:limb|prosthetic)\b/i,
    "Vaal Incursion prosthetic limb mod requires #15 death-loss audit.",
  ],
  [
    /\bforsaken\b|\bunknown\s+stat\b|\[unparsed\]|\[unrecognized\]/i,
    "Explicitly flagged as unparsed/unrecognized modifier line.",
  ],
  [
    /\b(?:heavy\s+stun\s+buildup|electrocute\s+buildup|flammability\s+magnitude)\b/i,
    "Buildup/threshold modifier may not reflect full PoE2 Pinnacle boss cadence.",
  ],
];

const HEADER_LINE_RE =
  /^(?:Rarity:|Item Class:|Unique ID:|Item Level:|Quality:|Sockets:|Rune:|LevelReq:|Implicits:|Variant:|Selected |Has Alt |League:|Radius:|Limited to:|Armour:|Evasion:|Energy Shield:|Block Chance:|Physical Damage:|Elemental Damage:|Chaos Damage:|Critical Hit Chance:|Attacks per Second:|Requirements:|Str:|Dex:|Int:|Level:|--------$)/i;

export function scanUnparsedMods(
  itemsPayload: Readonly<Record<string, unknown>>,
  configPayload: Readonly<Record<string, unknown>>,
): UnparsedModsAudit {
  const entries: UnparsedModEntry[] = [];
  const seen = new Set<string>();

  const slots = readRecordArray(itemsPayload, "slots");
  const items = readRecordArray(itemsPayload, "items");
  const slotByItemId = new Map<number, string>();
  for (const sl of slots) {
    const sname = readStringOr(sl, "name").trim();
    const selId =
      readInteger(sl, "selItemId", 0) ||
      readInteger(sl, "selectedId", 0) ||
      readInteger(sl, "itemId", 0);
    if (sname.length > 0 && selId > 0) {
      slotByItemId.set(selId, sname);
    }
  }

  for (const it of items) {
    const iid = readInteger(it, "id", 0);
    const slot = slotByItemId.get(iid) ?? readStringOr(it, "slot");
    const itemName = readStringOr(it, "name") || readStringOr(it, "baseName") || `Item #${iid}`;

    for (const explicitUnparsed of [
      ...readStringArray(it, "unparsedMods"),
      ...readStringArray(it, "unknownMods"),
      ...readStringArray(it, "unparsedLines"),
    ]) {
      const clean = stripPobColorCodes(explicitUnparsed).trim();
      const key = `item:${slot}:${clean}`;
      if (clean.length > 0 && !seen.has(key)) {
        seen.add(key);
        entries.push({
          source: "item",
          ...(slot.length > 0 ? { slot } : {}),
          itemName,
          line: clean,
          reason: "Reported as unparsed/unrecognized by PoB2 item parser.",
        });
      }
    }

    const rawText = readStringOr(it, "raw");
    if (rawText.length > 0) {
      for (const rawLine of rawText.split(/\r?\n/)) {
        const clean = stripPobColorCodes(rawLine).trim();
        if (clean.length === 0 || HEADER_LINE_RE.test(clean)) {
          continue;
        }
        for (const [pat, reason] of KNOWN_UNPARSED_HINTS) {
          if (pat.test(clean)) {
            const key = `item:${slot}:${clean}`;
            if (!seen.has(key)) {
              seen.add(key);
              entries.push({
                source: "item",
                ...(slot.length > 0 ? { slot } : {}),
                itemName,
                line: clean,
                reason,
              });
            }
            break;
          }
        }
      }
    }
  }

  const customMods = readStringOr(configPayload, "customMods");
  for (const explicitUnparsed of readStringArray(configPayload, "unparsedCustomMods")) {
    const clean = stripPobColorCodes(explicitUnparsed).trim();
    const key = `cfg:${clean}`;
    if (clean.length > 0 && !seen.has(key)) {
      seen.add(key);
      entries.push({
        source: "custom_mods",
        line: clean,
        reason: "Reported as unparsed custom modifier by PoB2 ConfigTab.",
      });
    }
  }
  if (customMods.length > 0) {
    for (const line of customMods.split(/\r?\n/)) {
      const clean = stripPobColorCodes(line).trim();
      if (clean.length === 0 || clean.startsWith("#") || clean.startsWith("//")) {
        continue;
      }
      for (const [pat, reason] of KNOWN_UNPARSED_HINTS) {
        if (pat.test(clean)) {
          const key = `cfg:${clean}`;
          if (!seen.has(key)) {
            seen.add(key);
            entries.push({
              source: "custom_mods",
              line: clean,
              reason,
            });
          }
          break;
        }
      }
    }
  }

  return { count: entries.length, entries };
}

// ============================================================================
// #36 Lineage Support Gem (`isLineage`) Cross-Group Limit-1 Conflict Detector
// ============================================================================

export const KNOWN_LINEAGE_SUPPORTS: ReadonlySet<string> = new Set([
  "ailith's chimes",
  "arbiter's ignition",
  "atalui's bloodletting",
  "atziri's allure",
  "brutus' brain",
  "cadiro's gambit",
  "dialla's desire",
  "doryani's contingency",
  "einhar's beastrite",
  "esh's radiance",
  "garukhan's resolve",
  "kalisa's crescendo",
  "kulemak's dominion",
  "kurgal's leash",
  "rakiata's flow",
  "rigwald's ferocity",
  "sione's temper",
  "tacati's ire",
  "tecrod's revenge",
  "tul's stillness",
  "uhtred's augury",
  "uhtred's exodus",
  "uhtred's omen",
  "uul-netol's embrace",
  "varashta's blessing",
  "vilenta's propulsion",
  "xoph's pyre",
]);

export interface LineageConflictEntry {
  readonly kind: "lineage_limit_1_conflict" | "same_group_gem_family_conflict";
  readonly severity: "critical" | "warning";
  readonly gemName: string;
  readonly gemFamily?: string | undefined;
  readonly groups: readonly number[];
  readonly message: string;
}

export interface LineageSupportAudit {
  readonly conflicts: readonly LineageConflictEntry[];
  readonly lineageGemsUsed: readonly string[];
  readonly standardSupportsRepeatedAcrossGroupsAllowed: true;
}

function isLineageGemRecord(
  gem: Readonly<Record<string, unknown>>,
  extraLineageNames?: ReadonlySet<string>,
): boolean {
  if (readBoolOr(gem, "isLineage", false)) {
    return true;
  }
  const tags = readRecord(gem, "tags");
  if (tags.lineage === true) {
    return true;
  }
  const rawName = (readStringOr(gem, "nameSpec") || readStringOr(gem, "name")).trim().toLowerCase();
  const stripped = rawName.replace(/\s+support$/i, "").trim();
  return (
    KNOWN_LINEAGE_SUPPORTS.has(stripped) ||
    KNOWN_LINEAGE_SUPPORTS.has(rawName) ||
    (extraLineageNames?.has(stripped) ?? false)
  );
}

export function auditLineageSupportConflicts(
  skillGroups: readonly Readonly<Record<string, unknown>>[],
  options: { readonly extraLineageNames?: ReadonlySet<string> | undefined } = {},
): LineageSupportAudit {
  const lineageOccurrences = new Map<string, { displayName: string; groups: number[] }>();
  const conflicts: LineageConflictEntry[] = [];

  for (let gi = 0; gi < skillGroups.length; gi += 1) {
    const grp = skillGroups[gi];
    if (grp === undefined || grp.enabled === false) {
      continue;
    }
    const groupIdx = gi + 1;
    const gems =
      readRecordArray(grp, "gems").length > 0
        ? readRecordArray(grp, "gems")
        : readRecordArray(grp, "gemList");

    const seenFamiliesInGroup = new Map<string, string[]>();

    for (const gem of gems) {
      if (gem.enabled === false) {
        continue;
      }
      const displayName = (readStringOr(gem, "nameSpec") || readStringOr(gem, "name")).trim();
      if (displayName.length === 0) {
        continue;
      }
      const normName = displayName
        .toLowerCase()
        .replace(/\s+support$/i, "")
        .trim();

      if (isLineageGemRecord(gem, options.extraLineageNames)) {
        const rec = lineageOccurrences.get(normName) ?? { displayName, groups: [] };
        rec.groups.push(groupIdx);
        lineageOccurrences.set(normName, rec);
      }

      const fam = readStringOr(gem, "gemFamily").trim();
      if (fam.length > 0) {
        const list = seenFamiliesInGroup.get(fam) ?? [];
        list.push(displayName);
        seenFamiliesInGroup.set(fam, list);
      }
    }

    for (const [fam, names] of seenFamiliesInGroup.entries()) {
      if (names.length > 1) {
        conflicts.push({
          kind: "same_group_gem_family_conflict",
          severity: "warning",
          gemName: names.join(" / "),
          gemFamily: fam,
          groups: [groupIdx],
          message: `Skill group #${groupIdx} contains ${names.length} supports from the same gemFamily \`${fam}\` (${names.join(", ")}); PoE2 allows max 1 support per gemFamily per skill group.`,
        });
      }
    }
  }

  const lineageGemsUsed: string[] = [];
  for (const rec of lineageOccurrences.values()) {
    lineageGemsUsed.push(rec.displayName);
    if (rec.groups.length > 1) {
      const uniqueGroups = [...new Set(rec.groups)].sort((a, b) => a - b);
      conflicts.push({
        kind: "lineage_limit_1_conflict",
        severity: "critical",
        gemName: rec.displayName,
        groups: uniqueGroups,
        message: `Lineage Support \`${rec.displayName}\` (\`isLineage=true\`) is equipped ${rec.groups.length} times across skill group(s) ${uniqueGroups.map((g) => `#${g}`).join(", ")}; PoE2 enforces a strict 1-per-character limit on Lineage Supports.`,
      });
    }
  }

  lineageGemsUsed.sort((a, b) => a.localeCompare(b));
  return {
    conflicts,
    lineageGemsUsed,
    standardSupportsRepeatedAcrossGroupsAllowed: true,
  };
}
