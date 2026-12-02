// SPDX-License-Identifier: GPL-3.0-only
import { foldHan, hasCjk } from "@pob4agents/core";

/**
 * PoE1-only base hallucination guard, removed 0.4/0.5 lever messages, and static 0.5.5 levers.
 * Pure isomorphic module (0 node:* imports).
 */

import type { AffixSide, LeverEntry } from "../types.js";
import { CrossGameBaseError } from "./state_helpers.js";
import { buildRemovedLeverMessages, CRAFT_VERSION_RULES } from "./version_rules.js";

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
      "Use a valid PoE2 0.5.5 base item (e.g. `Vile Robe`, `Attuned Wand`, `Emerald`, `Breach Ring`, `Solar Amulet`).",
    );
  }
}

export const REMOVED_LEVER_MESSAGES: Readonly<Record<string, readonly [string, string]>> =
  buildRemovedLeverMessages(CRAFT_VERSION_RULES);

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
  const floors = CRAFT_VERSION_RULES.currencyMinModLevelFloors;
  return [
    makeLever("orb_of_transmutation", "Orb of Transmutation", "basic_orb", true, "normal->magic", {
      minModLevelFloor: floors.transmutation.base,
    }),
    makeLever(
      "greater_orb_of_transmutation",
      "Greater Orb of Transmutation",
      "basic_orb",
      true,
      "normal->magic",
      { minModLevelFloor: floors.transmutation.greater },
    ),
    makeLever(
      "perfect_orb_of_transmutation",
      "Perfect Orb of Transmutation",
      "basic_orb",
      true,
      "normal->magic",
      { minModLevelFloor: floors.transmutation.perfect },
    ),
    makeLever("orb_of_augmentation", "Orb of Augmentation", "basic_orb", true, "magic->magic", {
      minModLevelFloor: floors.augmentation.base,
    }),
    makeLever(
      "greater_orb_of_augmentation",
      "Greater Orb of Augmentation",
      "basic_orb",
      true,
      "magic->magic",
      { minModLevelFloor: floors.augmentation.greater },
    ),
    makeLever(
      "perfect_orb_of_augmentation",
      "Perfect Orb of Augmentation",
      "basic_orb",
      true,
      "magic->magic",
      { minModLevelFloor: floors.augmentation.perfect },
    ),
    makeLever("regal_orb", "Regal Orb", "basic_orb", true, "magic->rare", {
      minModLevelFloor: floors.regal.base,
    }),
    makeLever("greater_regal_orb", "Greater Regal Orb", "basic_orb", true, "magic->rare", {
      minModLevelFloor: floors.regal.greater,
    }),
    makeLever("perfect_regal_orb", "Perfect Regal Orb", "basic_orb", true, "magic->rare", {
      minModLevelFloor: floors.regal.perfect,
    }),
    makeLever("exalted_orb", "Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.exalted.base,
    }),
    makeLever("greater_exalted_orb", "Greater Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.exalted.greater,
    }),
    makeLever("perfect_exalted_orb", "Perfect Exalted Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.exalted.perfect,
    }),
    makeLever("chaos_orb", "Chaos Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.chaos.base,
    }),
    makeLever("greater_chaos_orb", "Greater Chaos Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.chaos.greater,
    }),
    makeLever("perfect_chaos_orb", "Perfect Chaos Orb", "basic_orb", true, "rare->rare", {
      minModLevelFloor: floors.chaos.perfect,
    }),
    makeLever("orb_of_alchemy", "Orb of Alchemy", "basic_orb", true, "normal->rare", {
      minModLevelFloor: floors.alchemy.base,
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
      maxItemLevel: CRAFT_VERSION_RULES.boneMaxItemLevels.gnawed,
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.gnawed,
    }),
    makeLever("preserved_jawbone", "Preserved Jawbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
    }),
    makeLever("ancient_jawbone", "Ancient Jawbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
    }),
    makeLever("gnawed_rib", "Gnawed Rib", "bone", true, "rare->desecrated", {
      maxItemLevel: CRAFT_VERSION_RULES.boneMaxItemLevels.gnawed,
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.gnawed,
    }),
    makeLever("preserved_rib", "Preserved Rib", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
    }),
    makeLever("ancient_rib", "Ancient Rib", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
    }),
    makeLever("gnawed_collarbone", "Gnawed Collarbone", "bone", true, "rare->desecrated", {
      maxItemLevel: CRAFT_VERSION_RULES.boneMaxItemLevels.gnawed,
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.gnawed,
    }),
    makeLever("preserved_collarbone", "Preserved Collarbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.preserved,
    }),
    makeLever("ancient_collarbone", "Ancient Collarbone", "bone", true, "rare->desecrated", {
      minModLevelFloor: CRAFT_VERSION_RULES.currencyMinModLevelFloors.bone.ancient,
    }),
    ...Object.values(CRAFT_VERSION_RULES.disabledLegacyCurrencies)
      .filter((entry) => entry.removedInPatch.startsWith("removed_"))
      .map((entry) =>
        makeLever(entry.leverId, entry.name, entry.category, false, entry.removedInPatch),
      ),
  ];
}

export function buildStaticLevers(): LeverEntry[] {
  return [...buildCoreOrbLevers(), ...buildOmenAndBoneLevers()];
}
