// SPDX-License-Identifier: GPL-3.0-only
import {
  type CrossRealmStatEntry,
  type CrossRealmStatMap,
  CrossRealmStatMapSchema,
  type MissingTranslationEntry,
  type Pob2BaseItem,
  parseWithSchema,
  type TriRealmTabletRelicDict,
} from "./schemas.js";
import { buildZhToBaseOverlay, TRI_REALM_TABLET_RELIC_DICT } from "./tablet_relic_dict.js";
import type { RealmMetadataBundle, Trade2Realm, Trade2StatsDoc } from "./types.js";

function indexStatsById(stats: Trade2StatsDoc): Map<string, { group: string; text: string }> {
  const index = new Map<string, { group: string; text: string }>();
  for (const group of stats.result) {
    for (const entry of group.entries) {
      if (!index.has(entry.id) && entry.text.trim().length > 0) {
        index.set(entry.id, { group: group.id, text: entry.text.trim() });
      }
    }
  }
  return index;
}

function roundPct(count: number, total: number): number {
  if (total === 0) {
    return 100;
  }
  return Math.round((count / total) * 10_000) / 100;
}

/**
 * Builds a tri-realm (`intl` / `tw` / `cn`) `stat_id` map using `intl` as the canonical keyset.
 * Missing `tw` or `cn` translations automatically fall back to English (`intl`) and are recorded
 * in `missingTranslations` for PoE2 1.0 launch-week tracking.
 */
export function buildCrossRealmStatMap(
  bundles: Readonly<Record<Trade2Realm, RealmMetadataBundle>>,
  poe2Patch = "0.5.5",
): CrossRealmStatMap {
  const intlMap = indexStatsById(bundles.intl.stats);
  const twMap = indexStatsById(bundles.tw.stats);
  const cnMap = indexStatsById(bundles.cn.stats);

  const sortedIds = [...intlMap.keys()].sort();
  const entries: CrossRealmStatEntry[] = [];
  const missingTranslations: MissingTranslationEntry[] = [];
  let twTranslatedCount = 0;
  let cnTranslatedCount = 0;

  for (const statId of sortedIds) {
    const intlEntry = intlMap.get(statId);
    if (intlEntry === undefined) {
      continue;
    }
    const twRaw = twMap.get(statId)?.text;
    const cnRaw = cnMap.get(statId)?.text;
    const twFallback = twRaw === undefined || twRaw.length === 0;
    const cnFallback = cnRaw === undefined || cnRaw.length === 0;

    if (!twFallback) {
      twTranslatedCount += 1;
    }
    if (!cnFallback) {
      cnTranslatedCount += 1;
    }

    entries.push({
      statId,
      group: intlEntry.group,
      intl: intlEntry.text,
      tw: twFallback ? intlEntry.text : twRaw,
      cn: cnFallback ? intlEntry.text : cnRaw,
      twFallback,
      cnFallback,
    });

    const missingRealms: Array<"tw" | "cn"> = [];
    if (twFallback) {
      missingRealms.push("tw");
    }
    if (cnFallback) {
      missingRealms.push("cn");
    }
    if (missingRealms.length > 0) {
      missingTranslations.push({
        statId,
        group: intlEntry.group,
        intlText: intlEntry.text,
        missingRealms,
      });
    }
  }

  const totalStats = entries.length;
  return parseWithSchema(
    CrossRealmStatMapSchema,
    {
      poe2Patch,
      totalStats,
      twTranslatedCount,
      cnTranslatedCount,
      twCoveragePct: roundPct(twTranslatedCount, totalStats),
      cnCoveragePct: roundPct(cnTranslatedCount, totalStats),
      entries,
      missingTranslations,
    },
    "CrossRealmStatMap",
  );
}

export function formatMissingTranslationReportMd(statMap: CrossRealmStatMap): string {
  const lines: string[] = [
    `# PoE2 ${statMap.poe2Patch} Missing Translation Report`,
    "",
    `- Total canonical \`stat_id\` entries: **${statMap.totalStats}**`,
    `- TW coverage: **${statMap.twTranslatedCount}/${statMap.totalStats}** (${statMap.twCoveragePct}%)`,
    `- CN coverage: **${statMap.cnTranslatedCount}/${statMap.totalStats}** (${statMap.cnCoveragePct}%)`,
    `- Entries falling back to English: **${statMap.missingTranslations.length}**`,
    "",
  ];

  if (statMap.missingTranslations.length === 0) {
    lines.push("All canonical `stat_id` entries have complete `tw` and `cn` translations.");
    return `${lines.join("\n")}\n`;
  }

  lines.push("| `stat_id` | Group | Missing Realms | English Fallback |");
  lines.push("| :--- | :---: | :---: | :--- |");
  for (const item of statMap.missingTranslations) {
    const escapedText = item.intlText.replaceAll("|", "\\|");
    lines.push(
      `| \`${item.statId}\` | ${item.group} | ${item.missingRealms.join(", ")} | ${escapedText} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export interface BilingualBaseIndexResult {
  readonly baseToSlug: Readonly<Record<string, string>>;
  readonly zhToBase: Readonly<Record<string, string>>;
  readonly missingBaseTranslations: readonly {
    readonly canonicalEn: string;
    readonly missingRealms: readonly ("tw" | "cn")[];
  }[];
}

/**
 * Combines PoB2 `Bases/*.lua` records, optional `zh-rCN` / `zh-rTW` base translation maps,
 * and the `#34-B6` tri-realm Tablet & Relic base dictionary with English fallback reporting.
 */
export function buildBilingualBaseIndex(
  bases: readonly Pob2BaseItem[],
  cnBaseNames: Readonly<Record<string, string>> = {},
  twBaseNames: Readonly<Record<string, string>> = {},
  tabletRelicDict: TriRealmTabletRelicDict = TRI_REALM_TABLET_RELIC_DICT,
): BilingualBaseIndexResult {
  const baseToSlug: Record<string, string> = {};
  const zhToBase: Record<string, string> = { ...buildZhToBaseOverlay() };
  const missingBaseTranslations: Array<{
    canonicalEn: string;
    missingRealms: Array<"tw" | "cn">;
  }> = [];

  for (const tablet of tabletRelicDict.tabletBases) {
    baseToSlug[tablet.canonicalEn] = tablet.slug;
  }
  for (const relic of tabletRelicDict.relicBases) {
    baseToSlug[relic.canonicalEn] = relic.slug;
  }

  for (const base of bases) {
    baseToSlug[base.name] = base.baseSlug;
    const cn = cnBaseNames[base.name]?.trim();
    const tw = twBaseNames[base.name]?.trim();
    const missing: Array<"tw" | "cn"> = [];
    if (tw !== undefined && tw.length > 0) {
      zhToBase[tw] = base.name;
    } else {
      missing.push("tw");
    }
    if (cn !== undefined && cn.length > 0) {
      zhToBase[cn] = base.name;
    } else {
      missing.push("cn");
    }
    if (missing.length > 0) {
      missingBaseTranslations.push({ canonicalEn: base.name, missingRealms: missing });
    }
  }

  missingBaseTranslations.sort((a, b) => a.canonicalEn.localeCompare(b.canonicalEn));
  return { baseToSlug, zhToBase, missingBaseTranslations };
}
