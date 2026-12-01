// SPDX-License-Identifier: GPL-3.0-only
/**
 * PoE1-only base hallucination guard, removed 0.4/0.5 lever messages, and static 0.5.5 levers.
 * Pure isomorphic module (0 node:* imports).
 */

import { foldHan, hasCjk } from "./han_fold.js";
import { CrossGameBaseError } from "./state_helpers.js";
import type { AffixSide, LeverEntry } from "./types.js";

export const FALLBACK_BASE_SUGGESTIONS: readonly string[] = [
  "Vile Robe",
  "Attuned Wand",
  "Solar Amulet",
  "Breach Ring",
  "Grounding Charm",
] as const;

export const POE1_ONLY_BASES: Readonly<Record<string, string>> = {
  "viridian jewel":
    "PoE1 jewel base; PoE2 uses Ruby, Emerald, Sapphire, Diamond, and Time-Lost Jewels.",
  "crimson jewel":
    "PoE1 jewel base; PoE2 uses Ruby, Emerald, Sapphire, Diamond, and Time-Lost Jewels.",
  "cobalt jewel":
    "PoE1 jewel base; PoE2 uses Ruby, Emerald, Sapphire, Diamond, and Time-Lost Jewels.",
  "prismatic jewel":
    "PoE1 jewel base; PoE2 uses Ruby, Emerald, Sapphire, Diamond, and Time-Lost Jewels.",
  "murderous eye jewel": "PoE1 Abyss jewel base; Abyss jewels do not exist in PoE2.",
  "searching eye jewel": "PoE1 Abyss jewel base; Abyss jewels do not exist in PoE2.",
  "hypnotic eye jewel": "PoE1 Abyss jewel base; Abyss jewels do not exist in PoE2.",
  "ghastly eye jewel": "PoE1 Abyss jewel base; Abyss jewels do not exist in PoE2.",
  "cluster jewel": "PoE1 Cluster Jewels do not exist in PoE2.",
  "small cluster jewel": "PoE1 Cluster Jewels do not exist in PoE2.",
  "medium cluster jewel": "PoE1 Cluster Jewels do not exist in PoE2.",
  "large cluster jewel": "PoE1 Cluster Jewels do not exist in PoE2.",
  "vaal regalia":
    "PoE1 ES Body Armour base; PoE2 uses Vile Robe / Ancestral Robe (`Body_Armours_int`).",
  "astral plate":
    "PoE1 Armour Body base; PoE2 uses Conquered Plate / Ornate Plate (`Body_Armours_str`).",
  "stygian vise":
    "PoE1 Abyssal Socket belt; PoE2 belts have Charm slots (`Utility Belt`, `Heavy Belt`).",
  mageblood: "PoE1 unique Utility Flask belt; PoE2 has no Utility Flasks.",
  "hubris circlet":
    "PoE1 ES Helmet base; PoE2 uses Kamasan Tiara / Ancestral Tiara (`Helmets_int`).",
  "sorcerer boots":
    "PoE1 ES Boots base; PoE2 uses Sekhema Sandals / Silken Slippers (`Boots_int`).",
  "sorcerer gloves":
    "PoE1 ES Gloves base; PoE2 uses Sirenscale Gloves / Sombre Gloves (`Gloves_int`).",
  "spiked gloves": "PoE1 Atlas gloves base; not in PoE2.",
  "fingerless silk gloves": "PoE1 Atlas gloves base; not in PoE2.",
  "gripped gloves": "PoE1 Atlas gloves base; not in PoE2.",
  "two-toned boots": "PoE1 Atlas boots base; not in PoE2.",
  "opal ring": "PoE1 Atlas ring base; PoE2 uses Breach Ring / Amethyst Ring / Prismatic Ring.",
  "steel ring": "PoE1 Atlas ring base; not in PoE2.",
  "vermillion ring": "PoE1 Atlas ring base; not in PoE2.",
  "crystal belt": "PoE1 Atlas belt base; not in PoE2.",
  "marble amulet": "PoE1 Atlas amulet base; PoE2 uses Solar Amulet / Stellar Amulet.",
  "blue pearl amulet": "PoE1 Atlas amulet base; not in PoE2.",
  "bone helmet": "PoE1 Atlas helmet base; not in PoE2.",
  "titanium spirit shield": "PoE1 Spirit Shield base; PoE2 uses Foci (`Foci`).",
  "archon kite shield": "PoE1 Kite Shield base; PoE2 uses Crest Shields (`Shields_str_int`).",
  "imbued wand": "PoE1 wand base; PoE2 uses Attuned Wand / Siphoning Wand / Volatile Wand.",
  "profane wand": "PoE1 wand base; PoE2 uses Attuned Wand / Withered Wand.",
  "opal wand": "PoE1 wand base; PoE2 uses Attuned Wand / Galvanic Wand.",
  "thicket bow": "PoE1 bow base; PoE2 uses Dualstring Bow / Gemini Bow / Obliterator Bow.",
  "imperial bow": "PoE1 bow base; PoE2 uses Dualstring Bow / Gemini Bow.",
  "spine bow": "PoE1 bow base; PoE2 uses Dualstring Bow / Gemini Bow.",
  "jeweled foil": "PoE1 thrusting sword base; not in PoE2.",
  "jewelled foil": "PoE1 thrusting sword base; not in PoE2.",
  "quicksilver flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "granite flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "jade flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "quartz flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "diamond flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "silver flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "amethyst flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "bismuth flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "basalt flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "sulphur flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  "stibnite flask": "PoE1 Utility Flask; PoE2 only has Life/Mana Flasks and Belt Charms.",
  progenesis: "PoE1 unique Amethyst Flask; not in PoE2.",
  瓦尔法衣: "PoE1 ES 胸甲底材（Vaal Regalia），PoE2 对应先祖长袍 / 邪恶长袍（Vile Robe）。",
  星芒战铠: "PoE1 护甲胸甲底材（Astral Plate），PoE2 不存在。",
  冥河腰带: "PoE1 深渊插槽腰带（Stygian Vise），PoE2 不存在。",
  魔血: "PoE1 传奇功能药剂腰带（Mageblood），PoE2 无功能药剂。",
  星团珠宝: "PoE1 星团珠宝（Cluster Jewel），PoE2 不存在。",
  水银药剂: "PoE1 功能药剂（Quicksilver Flask），PoE2 仅保留血/蓝药与腰带咒符。",
  坚岩药剂: "PoE1 功能药剂（Granite Flask），PoE2 仅保留血/蓝药与腰带咒符。",
};

const POE1_CJK_KEYS: readonly string[] = Object.keys(POE1_ONLY_BASES).filter((k) => hasCjk(k));
const POE1_ASCII_RE = new RegExp(
  `(?<![a-z0-9])(?:${Object.keys(POE1_ONLY_BASES)
    .filter((k) => !hasCjk(k))
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})(?![a-z0-9])`,
);

export function checkPoe1BaseHallucination(rawBase: string): void {
  const s = rawBase.trim();
  if (s.length === 0) {
    return;
  }
  const low = s.toLowerCase();
  let hitKey: string | null = null;
  if (POE1_ONLY_BASES[low] !== undefined) {
    hitKey = low;
  } else if (!hasCjk(s)) {
    const m = POE1_ASCII_RE.exec(low);
    if (m !== null) {
      hitKey = m[0];
    }
  } else {
    const folded = foldHan(s);
    if (POE1_ONLY_BASES[folded] !== undefined) {
      hitKey = folded;
    } else {
      for (const k of POE1_CJK_KEYS) {
        if (folded.includes(k)) {
          hitKey = k;
          break;
        }
      }
      if (hitKey === null) {
        const m = POE1_ASCII_RE.exec(low);
        if (m !== null) {
          hitKey = m[0];
        }
      }
    }
  }
  if (hitKey !== null) {
    const detail = POE1_ONLY_BASES[hitKey] ?? "Not a PoE2 base.";
    throw new CrossGameBaseError(
      s,
      detail,
      "Use a valid PoE2 0.5.5 base item (e.g. `Vile Robe`, `Attuned Wand`, `Emerald`, `Breach Ring`, `Solar Amulet`) or run `pob` for PoE1.",
    );
  }
}

export const REMOVED_LEVER_MESSAGES: Readonly<Record<string, readonly [string, string]>> = {
  orb_of_scouring: [
    "PoE2 中不存在重铸石（Orb of Scouring）。",
    "使用三阶基础通货/剥离石/混沌石（配合削切预兆 Omen of Whittling）或更换白底重开。",
  ],
  orb_of_alteration: [
    "PoE2 中不存在改造石（Orb of Alteration）。",
    "使用高阶/完美蜕变石（floor 55/70）+ 增幅石批量洗魔法底，或在 4 词缀稀有装上用破裂石锁定核心词缀。",
  ],
  omen_of_homogenising_exaltation: [
    "同质化崇高预兆（Omen of Homogenising Exaltation）已于 PoE2 0.4.0 从掉落池移除。",
    "改用高阶/完美崇高石 + 左/右崇高预兆（Sinistral/Dextral Exaltation）、完美精华/合金（单件限 1 Crafted）或深渊亵渎骨头 + Boss 预兆。",
  ],
  omen_of_homogenising_coronation: [
    "同质化富豪预兆（Omen of Homogenising Coronation）已于 PoE2 0.4.0 从掉落池移除。",
    "改用高阶/完美富豪石 + 左/右富豪预兆（Sinistral/Dextral Coronation）或高阶精华升级魔法装。",
  ],
  omen_of_recombination: [
    "重组预兆（Omen of Recombination）与重组器已于 PoE2 0.5.0 退场停用。",
    "改用 4 词缀破裂石检查点 + 完美精华/维里西姆合金（单件限 1 Crafted）+ 深渊亵渎（单件限 1 Desecrated）。",
  ],
  recombinator: [
    "重组器（Recombinator）已于 PoE2 0.5.0（Return of the Ancients）退场停用。",
    "改用 4 词缀破裂石锁定最稀缺词缀 + 完美精华/维里西姆合金（单件限 1 Crafted）+ 削切预兆/深渊亵渎。",
  ],
};

function makeLever(
  leverId: string,
  name: string,
  category: string,
  isActiveDropInPatch: boolean,
  appliesToRarities: string,
  opts?: {
    readonly maxItemLevel?: number | null;
    readonly minModLevelFloor?: number | null;
    readonly omenSideConstraint?: AffixSide | null;
    readonly omenBossConstraint?: string | null;
  },
): LeverEntry {
  return {
    leverId,
    name,
    category,
    isActiveDropInPatch,
    appliesToRarities,
    targetClasses: [],
    maxItemLevel: opts?.maxItemLevel ?? null,
    minModLevelFloor: opts?.minModLevelFloor ?? null,
    omenSideConstraint: opts?.omenSideConstraint ?? null,
    omenBossConstraint: opts?.omenBossConstraint ?? null,
    forcedMods: {},
    description: "",
  };
}

function buildCoreOrbLevers(): LeverEntry[] {
  return [
    makeLever("orb_of_transmutation", "Orb of Transmutation", "basic_orb", true, "normal->magic", {
      minModLevelFloor: 1,
    }),
    makeLever(
      "greater_orb_of_transmutation",
      "Greater Orb of Transmutation",
      "basic_orb",
      true,
      "normal->magic",
      { minModLevelFloor: 55 },
    ),
    makeLever(
      "perfect_orb_of_transmutation",
      "Perfect Orb of Transmutation",
      "basic_orb",
      true,
      "normal->magic",
      { minModLevelFloor: 70 },
    ),
    makeLever("orb_of_augmentation", "Orb of Augmentation", "basic_orb", true, "magic->magic", {
      minModLevelFloor: 1,
    }),
    makeLever(
      "greater_orb_of_augmentation",
      "Greater Orb of Augmentation",
      "basic_orb",
      true,
      "magic->magic",
      { minModLevelFloor: 55 },
    ),
    makeLever(
      "perfect_orb_of_augmentation",
      "Perfect Orb of Augmentation",
      "basic_orb",
      true,
      "magic->magic",
      { minModLevelFloor: 70 },
    ),
    makeLever("regal_orb", "Regal Orb", "basic_orb", true, "magic->rare", { minModLevelFloor: 1 }),
    makeLever("greater_regal_orb", "Greater Regal Orb", "basic_orb", true, "magic->rare", {
      minModLevelFloor: 35,
    }),
    makeLever("perfect_regal_orb", "Perfect Regal Orb", "basic_orb", true, "magic->rare", {
      minModLevelFloor: 50,
    }),
    makeLever("exalted_orb", "Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: 1,
    }),
    makeLever("greater_exalted_orb", "Greater Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: 35,
    }),
    makeLever("perfect_exalted_orb", "Perfect Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: 50,
    }),
    makeLever("chaos_orb", "Chaos Orb", "basic_orb", true, "rare->rare", { minModLevelFloor: 1 }),
    makeLever("greater_chaos_orb", "Greater Chaos Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: 35,
    }),
    makeLever("perfect_chaos_orb", "Perfect Chaos Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: 50,
    }),
    makeLever("orb_of_alchemy", "Orb of Alchemy", "basic_orb", true, "normal->rare", {
      minModLevelFloor: 1,
    }),
    makeLever("orb_of_annulment", "Orb of Annulment", "basic_orb", true, "magic|rare->remove_1"),
    makeLever("fracturing_orb", "Fracturing Orb", "basic_orb", true, "rare_4plus->fracture_1"),
    makeLever("divine_orb", "Divine Orb", "basic_orb", true, "reroll_values"),
    makeLever("vaal_orb", "Vaal Orb", "basic_orb", true, "corrupt"),
  ];
}

function buildOmenAndBoneLevers(): LeverEntry[] {
  return [
    makeLever(
      "omen_of_sinistral_exaltation",
      "Omen of Sinistral Exaltation",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "prefix" },
    ),
    makeLever("omen_of_dextral_exaltation", "Omen of Dextral Exaltation", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_greater_exaltation", "Omen of Greater Exaltation", "omen", true, "omen"),
    makeLever(
      "omen_of_catalysing_exaltation",
      "Omen of Catalysing Exaltation",
      "omen",
      true,
      "omen",
    ),
    makeLever(
      "omen_of_sinistral_coronation",
      "Omen of Sinistral Coronation",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "prefix" },
    ),
    makeLever("omen_of_dextral_coronation", "Omen of Dextral Coronation", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_sinistral_alchemy", "Omen of Sinistral Alchemy", "omen", true, "omen", {
      omenSideConstraint: "prefix",
    }),
    makeLever("omen_of_dextral_alchemy", "Omen of Dextral Alchemy", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_sinistral_annulment", "Omen of Sinistral Annulment", "omen", true, "omen", {
      omenSideConstraint: "prefix",
    }),
    makeLever("omen_of_dextral_annulment", "Omen of Dextral Annulment", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_greater_annulment", "Omen of Greater Annulment", "omen", true, "omen"),
    makeLever("omen_of_sinistral_erasure", "Omen of Sinistral Erasure", "omen", true, "omen", {
      omenSideConstraint: "prefix",
    }),
    makeLever("omen_of_dextral_erasure", "Omen of Dextral Erasure", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_whittling", "Omen of Whittling", "omen", true, "omen"),
    makeLever(
      "omen_of_sinistral_crystallisation",
      "Omen of Sinistral Crystallisation",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "prefix" },
    ),
    makeLever(
      "omen_of_dextral_crystallisation",
      "Omen of Dextral Crystallisation",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "suffix" },
    ),
    makeLever(
      "omen_of_sinistral_necromancy",
      "Omen of Sinistral Necromancy",
      "omen",
      true,
      "omen",
      { omenSideConstraint: "prefix" },
    ),
    makeLever("omen_of_dextral_necromancy", "Omen of Dextral Necromancy", "omen", true, "omen", {
      omenSideConstraint: "suffix",
    }),
    makeLever("omen_of_light", "Omen of Light", "omen", true, "omen"),
    makeLever("omen_of_abyssal_echoes", "Omen of Abyssal Echoes", "omen", true, "omen"),
    makeLever("omen_of_the_liege", "Omen of the Liege", "omen", true, "omen", {
      omenBossConstraint: "amanamu",
    }),
    makeLever("omen_of_the_blackblooded", "Omen of the Blackblooded", "omen", true, "omen", {
      omenBossConstraint: "kurgal",
    }),
    makeLever("omen_of_the_sovereign", "Omen of the Sovereign", "omen", true, "omen", {
      omenBossConstraint: "ulaman",
    }),
    makeLever("omen_of_sanctification", "Omen of Sanctification", "omen", true, "omen"),
    makeLever("omen_of_corruption", "Omen of Corruption", "omen", true, "omen"),
    makeLever("gnawed_jawbone", "Gnawed Jawbone", "bone", true, "rare->desecrated", {
      maxItemLevel: 64,
      minModLevelFloor: 1,
    }),
    makeLever("preserved_jawbone", "Preserved Jawbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: 1,
    }),
    makeLever("ancient_jawbone", "Ancient Jawbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: 40,
    }),
    makeLever("gnawed_rib", "Gnawed Rib", "bone", true, "rare->desecrated", {
      maxItemLevel: 64,
      minModLevelFloor: 1,
    }),
    makeLever("preserved_rib", "Preserved Rib", "bone", true, "rare->desecrated", {
      minModLevelFloor: 1,
    }),
    makeLever("ancient_rib", "Ancient Rib", "bone", true, "rare->desecrated", {
      minModLevelFloor: 40,
    }),
    makeLever("gnawed_collarbone", "Gnawed Collarbone", "bone", true, "rare->desecrated", {
      maxItemLevel: 64,
      minModLevelFloor: 1,
    }),
    makeLever("preserved_collarbone", "Preserved Collarbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: 1,
    }),
    makeLever("ancient_collarbone", "Ancient Collarbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: 40,
    }),
    makeLever(
      "omen_of_homogenising_exaltation",
      "Omen of Homogenising Exaltation",
      "omen",
      false,
      "removed_0.4",
    ),
    makeLever(
      "omen_of_homogenising_coronation",
      "Omen of Homogenising Coronation",
      "omen",
      false,
      "removed_0.4",
    ),
    makeLever("omen_of_recombination", "Omen of Recombination", "omen", false, "removed_0.5"),
    makeLever("recombinator", "Recombinator", "removed", false, "removed_0.5"),
  ];
}

export function buildStaticLevers(): LeverEntry[] {
  return [...buildCoreOrbLevers(), ...buildOmenAndBoneLevers()];
}
