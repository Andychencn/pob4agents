// SPDX-License-Identifier: GPL-3.0-only
import { loadQuestKeysFromLua, type QuestRewardKeys } from "@pob4agents/lua-bridge";
import { readRecord, readStringOr } from "./worker_adapter.js";

export type PermanentQuestCategory = "spirit" | "resistance" | "skill_points" | "life" | "choice";

export interface CampaignQuestRewardSpec {
  readonly key: string;
  readonly act: string;
  readonly area: string;
  readonly label: string;
  readonly kind: "boolean" | "option";
  readonly category: PermanentQuestCategory;
  readonly spiritBonus?: number | undefined;
  readonly skillPointsBonus?: number | undefined;
  readonly resistBonus?: Readonly<Record<string, number>> | undefined;
  readonly statHintPatterns: readonly RegExp[];
}

export const BUILTIN_CAMPAIGN_QUEST_REWARDS: readonly CampaignQuestRewardSpec[] = [
  {
    key: "questAct 1ClearfellBeira",
    act: "Act 1",
    area: "Clearfell",
    label: "Act 1 Clearfell — Beira of the Rotten Pack (+10% Cold Resistance)",
    kind: "boolean",
    category: "resistance",
    resistBonus: { Cold: 10 },
    statHintPatterns: [/beira/i, /\+10%.*cold\s+resistance/i],
  },
  {
    key: "questAct 1FreythornKing In The Mists",
    act: "Act 1",
    area: "Freythorn",
    label: "Act 1 Freythorn — King in the Mists (+30 Spirit)",
    kind: "boolean",
    category: "spirit",
    spiritBonus: 30,
    statHintPatterns: [/king\s+in\s+the\s+mists/i, /\+30\s+to\s+spirit/i],
  },
  {
    key: "questAct 1Ogham ManorCandlemass",
    act: "Act 1",
    area: "Ogham Manor",
    label: "Act 1 Ogham Manor — Candlemass (+20 Maximum Life)",
    kind: "boolean",
    category: "life",
    statHintPatterns: [/candlemass/i, /\+20\s+to\s+maximum\s+life/i],
  },
  {
    key: "questAct 2Spires of DesharSisters of Garukhan Shrine",
    act: "Act 2",
    area: "Spires of Deshar",
    label: "Act 2 Spires of Deshar — Sisters of Garukhan (+10% Lightning Resistance)",
    kind: "boolean",
    category: "resistance",
    resistBonus: { Lightning: 10 },
    statHintPatterns: [/garukhan/i, /\+10%.*lightning\s+resistance/i],
  },
  {
    key: "questAct 3Azak BogIgnagduk",
    act: "Act 3",
    area: "Azak Bog",
    label: "Act 3 Azak Bog — Ignagduk, the Bog Witch (+30 Spirit)",
    kind: "boolean",
    category: "spirit",
    spiritBonus: 30,
    statHintPatterns: [/ignagduk/i, /\+30\s+to\s+spirit/i],
  },
  {
    key: "questAct 3Jiquani's MachinariumBlackjaw",
    act: "Act 3",
    area: "Jiquani's Machinarium",
    label: "Act 3 Jiquani's Machinarium — Blackjaw (+10% Fire Resistance)",
    kind: "boolean",
    category: "resistance",
    resistBonus: { Fire: 10 },
    statHintPatterns: [/blackjaw/i, /\+10%.*fire\s+resistance/i],
  },
  {
    key: "questAct 4Eye of HinekoraSilent Hall",
    act: "Act 4",
    area: "Eye of Hinekora",
    label: "Act 4 Eye of Hinekora — Silent Hall (+5% Maximum Mana)",
    kind: "boolean",
    category: "choice",
    statHintPatterns: [/silent\s+hall/i, /5%\s+increased\s+maximum\s+mana/i],
  },
  {
    key: "questInterlude 2Khari CrossingMolten Shrine",
    act: "Interlude 2",
    area: "Khari Crossing",
    label: "Interlude 2 Khari Crossing — Molten Shrine (+5% All Elemental Resistances)",
    kind: "boolean",
    category: "resistance",
    resistBonus: { Fire: 5, Cold: 5, Lightning: 5 },
    statHintPatterns: [/molten\s+shrine/i, /\+5%.*all\s+elemental\s+resistances/i],
  },
  {
    key: "questInterlude 3Kriar VillageLythara",
    act: "Interlude 3",
    area: "Kriar Village",
    label: "Interlude 3 Kriar Village — Lythara (+40 Spirit)",
    kind: "boolean",
    category: "spirit",
    spiritBonus: 40,
    statHintPatterns: [/lythara/i, /\+40\s+to\s+spirit/i],
  },
  {
    key: "questAct 2Valley of the TitansMedallion",
    act: "Act 2",
    area: "Valley of the Titans",
    label: "Act 2 Valley of the Titans — Ancient Vows Medallion Choice",
    kind: "option",
    category: "choice",
    statHintPatterns: [/medallion/i, /ancient\s+vows/i],
  },
  {
    key: "questAct 3Venom CryptsVenom Draught",
    act: "Act 3",
    area: "Venom Crypts",
    label: "Act 3 Venom Crypts — Servi's Venom Draught Choice",
    kind: "option",
    category: "choice",
    statHintPatterns: [/venom\s+draught/i],
  },
  {
    key: "questAct 4Eye of HinekoraTribal Medicine",
    act: "Act 4",
    area: "Eye of Hinekora",
    label: "Act 4 Eye of Hinekora — Tribal Medicine Choice",
    kind: "option",
    category: "choice",
    statHintPatterns: [/tribal\s+medicine/i],
  },
  {
    key: "questAct 4Halls Of The DeadTawhoa's Test",
    act: "Act 4",
    area: "Halls of the Dead",
    label: "Act 4 Halls of the Dead — Tawhoa's Test",
    kind: "option",
    category: "choice",
    statHintPatterns: [/tawhoa/i],
  },
  {
    key: "questAct 4Halls Of The DeadTasalio's Test",
    act: "Act 4",
    area: "Halls of the Dead",
    label: "Act 4 Halls of the Dead — Tasalio's Test",
    kind: "option",
    category: "choice",
    statHintPatterns: [/tasalio/i],
  },
  {
    key: "questAct 4Halls Of The DeadNgamahu's Test",
    act: "Act 4",
    area: "Halls of the Dead",
    label: "Act 4 Halls of the Dead — Ngamahu's Test",
    kind: "option",
    category: "choice",
    statHintPatterns: [/ngamahu/i],
  },
  {
    key: "questAct 4Abandoned PrisonGoddess of Justice",
    act: "Act 4",
    area: "Abandoned Prison",
    label: "Act 4 Abandoned Prison — Goddess of Justice Choice",
    kind: "option",
    category: "choice",
    statHintPatterns: [/goddess\s+of\s+justice/i],
  },
  {
    key: "questInterlude 2QimahSeven Pillars",
    act: "Interlude 2",
    area: "Qimah",
    label: "Interlude 2 Qimah — Seven Pillars Choice",
    kind: "option",
    category: "choice",
    statHintPatterns: [/seven\s+pillars/i],
  },
];

export interface MissedQuestReward {
  readonly key: string;
  readonly act: string;
  readonly label: string;
  readonly kind: "boolean" | "option";
  readonly category: PermanentQuestCategory;
  readonly spiritBonus?: number | undefined;
  readonly skillPointsBonus?: number | undefined;
  readonly resistBonus?: Readonly<Record<string, number>> | undefined;
}

export interface CampaignQuestRewardsAudit {
  readonly source: "QuestRewards.lua" | "builtin_fallback";
  readonly checkedCount: number;
  readonly missedRewards: readonly MissedQuestReward[];
  readonly missingSpiritTotal: number;
  readonly missingSkillPointsTotal: number;
  readonly missingResists: Readonly<Record<string, number>>;
  readonly catalystJewelGuard: string;
}

export interface AuditQuestRewardsOptions {
  readonly engineDir?: string | undefined;
  readonly questKeysOverride?: QuestRewardKeys | undefined;
  readonly importedQuestStats?: readonly string[] | undefined;
  readonly expectedCampaignSkillPoints?: number | undefined;
  readonly reportedCampaignSkillPoints?: number | undefined;
}

function classifyDynamicQuestKey(key: string, kind: "boolean" | "option"): CampaignQuestRewardSpec {
  const known = BUILTIN_CAMPAIGN_QUEST_REWARDS.find((q) => q.key === key);
  if (known !== undefined) {
    return known;
  }
  const actMatch = /^quest(Act\s*\d+|Interlude\s*\d+)/i.exec(key);
  const act = actMatch?.[1] ?? "Campaign";
  const low = key.toLowerCase();
  const category: PermanentQuestCategory = low.includes("spirit")
    ? "spirit"
    : low.includes("res")
      ? "resistance"
      : low.includes("skill") || low.includes("passive") || low.includes("point")
        ? "skill_points"
        : kind === "option"
          ? "choice"
          : "life";
  return {
    key,
    act,
    area: key,
    label: `${act}: ${key.replace(/^quest/, "")}`,
    kind,
    category,
    ...(category === "skill_points" ? { skillPointsBonus: 2 } : {}),
    statHintPatterns: [new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")],
  };
}

export function auditCampaignQuestRewards(
  configPayload: Readonly<Record<string, unknown>>,
  options: AuditQuestRewardsOptions = {},
): CampaignQuestRewardsAudit {
  const dynamicKeys =
    options.questKeysOverride ??
    (options.engineDir !== undefined ? loadQuestKeysFromLua(options.engineDir) : null);
  const source: "QuestRewards.lua" | "builtin_fallback" =
    dynamicKeys !== null &&
    (dynamicKeys.booleanKeys.length > 0 || dynamicKeys.optionKeys.length > 0)
      ? "QuestRewards.lua"
      : "builtin_fallback";

  const specs: CampaignQuestRewardSpec[] =
    source === "QuestRewards.lua" && dynamicKeys !== null
      ? [
          ...dynamicKeys.booleanKeys.map((k) => classifyDynamicQuestKey(k, "boolean")),
          ...dynamicKeys.optionKeys.map((k) => classifyDynamicQuestKey(k, "option")),
        ]
      : [...BUILTIN_CAMPAIGN_QUEST_REWARDS];

  const inputs = {
    ...readRecord(configPayload, "vars"),
    ...readRecord(configPayload, "inputs"),
  };
  const customMods = readStringOr(configPayload, "customMods");
  const importedLines = [
    ...(options.importedQuestStats ?? []),
    ...customMods.split(/\r?\n/).filter((ln) => ln.trim().length > 0),
  ];

  const missedRewards: MissedQuestReward[] = [];
  let missingSpiritTotal = 0;
  let missingSkillPointsTotal = 0;
  const missingResists: Record<string, number> = {};

  for (const spec of specs) {
    const val = inputs[spec.key];
    const satisfiedInConfig =
      spec.kind === "boolean"
        ? val === true
        : typeof val === "string" && val.trim().length > 0 && val.trim().toLowerCase() !== "none";
    const satisfiedInImported =
      importedLines.length > 0 &&
      spec.statHintPatterns.some((pat) => importedLines.some((ln) => pat.test(ln)));

    if (!satisfiedInConfig && !satisfiedInImported) {
      missedRewards.push({
        key: spec.key,
        act: spec.act,
        label: spec.label,
        kind: spec.kind,
        category: spec.category,
        ...(spec.spiritBonus !== undefined ? { spiritBonus: spec.spiritBonus } : {}),
        ...(spec.skillPointsBonus !== undefined ? { skillPointsBonus: spec.skillPointsBonus } : {}),
        ...(spec.resistBonus !== undefined ? { resistBonus: spec.resistBonus } : {}),
      });
      if (spec.spiritBonus !== undefined) missingSpiritTotal += spec.spiritBonus;
      if (spec.skillPointsBonus !== undefined) missingSkillPointsTotal += spec.skillPointsBonus;
      if (spec.resistBonus !== undefined) {
        for (const [el, amt] of Object.entries(spec.resistBonus)) {
          missingResists[el] = (missingResists[el] ?? 0) + amt;
        }
      }
    }
  }

  if (
    options.expectedCampaignSkillPoints !== undefined &&
    options.reportedCampaignSkillPoints !== undefined &&
    options.reportedCampaignSkillPoints < options.expectedCampaignSkillPoints
  ) {
    const deficit = options.expectedCampaignSkillPoints - options.reportedCampaignSkillPoints;
    missingSkillPointsTotal += deficit;
    missedRewards.push({
      key: "campaign_passive_skill_points",
      act: "Campaign",
      label: `Campaign Permanent Skill Points (${options.reportedCampaignSkillPoints}/${options.expectedCampaignSkillPoints}; missing ${deficit} point(s))`,
      kind: "boolean",
      category: "skill_points",
      skillPointsBonus: deficit,
    });
  }

  return {
    source,
    checkedCount: specs.length,
    missedRewards,
    missingSpiritTotal,
    missingSkillPointsTotal,
    missingResists,
    catalystJewelGuard:
      "Breach Catalysts apply to jewellery (Rings/Amulets) only; never recommend Breach Catalysts on normal jewels.",
  };
}
