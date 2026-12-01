// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, err, ok, type Result } from "@pob4agents/core";
import {
  encodeTrade2SearchUrl,
  isRecord,
  makeSecurableStatus,
  type Realm,
  readOptionalNumber,
} from "../shared/guards.js";
import { candidateMapStats, resolveSemanticIntent } from "./meta_resolver.js";
import {
  type BuildStatsSnapshot,
  type BuildWarning,
  ONE_USE_TABLET_UNIQUES,
  PSEUDO_USES_REMAINING_ID,
  type RealmMeta,
  type ResolvedStat,
  type SecurableTabletQueryBody,
  type SecurableTabletQueryPayload,
  TABLET_BUDGETS,
  TABLET_STRATEGIES,
  TABLET_UNIQUE_BASE_MAP,
  TABLET_UNIQUE_LOCALIZATION_HINTS,
  type TabletBudget,
  type TabletPlanResult,
  type TabletStrategy,
  type Trade2StatGroup,
} from "./types.js";

export const STRATEGY_BASES: Readonly<Record<TabletStrategy, readonly string[]>> = {
  breach: ["Breach Tablet", "Breach Tablet", "Irradiated Tablet"],
  ritual: ["Ritual Tablet", "Ritual Tablet", "Irradiated Tablet"],
  abyss: ["Abyss Tablet", "Abyss Tablet", "Irradiated Tablet"],
  delirium: ["Delirium Tablet", "Delirium Tablet", "Irradiated Tablet"],
  expedition: ["Expedition Tablet", "Expedition Tablet", "Irradiated Tablet"],
  boss: ["Overseer Tablet", "Overseer Tablet", "Irradiated Tablet"],
  temple: ["Temple Tablet", "Temple Tablet", "Irradiated Tablet"],
  xp: ["Irradiated Tablet", "Irradiated Tablet", "Irradiated Tablet"],
  safe: ["Irradiated Tablet", "Irradiated Tablet"],
};

export const STRATEGY_INTENTS: Readonly<Record<TabletStrategy, readonly string[]>> = {
  breach: ["breach_wombgifts", "breach_hiveblood", "monster_effectiveness", "pack_size"],
  ritual: ["ritual_extra_reroll", "ritual_omen", "ritual_zero_reroll", "ritual_tribute"],
  abyss: ["abyss_extra", "abyss_desecrated", "abyss_double_rewards", "abyss_depths"],
  delirium: ["delirium_pause", "delirium_splinters", "delirium_duration", "pack_size"],
  expedition: ["expedition_duplicate_runic", "expedition_logbooks", "expedition_verisium"],
  boss: ["boss_quantity", "boss_rarity", "boss_waystones", "monster_effectiveness"],
  temple: ["temple_crystal", "temple_pack_size", "temple_rare_chests", "pack_size"],
  xp: ["experience", "pack_size", "magic_monsters"],
  safe: ["rare_monsters", "waystone_quantity", "safe_shrine", "safe_strongbox"],
};

export function unlockedSlotsForWaystone(waystoneMods: number): 1 | 2 | 3 {
  if (waystoneMods <= 2) {
    return 1;
  }
  if (waystoneMods <= 5) {
    return 2;
  }
  return 3;
}

export function isTabletStrategy(raw: string): raw is TabletStrategy {
  for (const s of TABLET_STRATEGIES) {
    if (s === raw) {
      return true;
    }
  }
  return false;
}

export function parseStrategy(raw: string): Result<TabletStrategy> {
  const low = raw.trim().toLowerCase();
  if (isTabletStrategy(low)) {
    return ok(low);
  }
  return err(
    new AppError("POE2-INVALID-ARGS", "InvalidArgs", `Unsupported strategy: ${raw}`, {
      exitCode: EXIT_CODES.INVALID_ARGS,
    }),
  );
}

export function isTabletBudget(raw: string): raw is TabletBudget {
  for (const b of TABLET_BUDGETS) {
    if (b === raw) {
      return true;
    }
  }
  return false;
}

export function parseBudget(raw: string): Result<TabletBudget> {
  const low = raw.trim().toLowerCase();
  if (isTabletBudget(low)) {
    return ok(low);
  }
  return err(
    new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Unsupported budget: ${raw} (expected starter|mid|endgame)`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    ),
  );
}

export function canonicalUniqueName(rawName: string | null | undefined): string | null {
  if (rawName === null || rawName === undefined) {
    return null;
  }
  const trimmed = rawName.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const needle = trimmed.toLowerCase();
  for (const [canon, hints] of Object.entries(TABLET_UNIQUE_LOCALIZATION_HINTS)) {
    for (const hint of hints) {
      if (hint.toLowerCase() === needle) {
        return canon;
      }
    }
  }
  for (const canon of Object.keys(TABLET_UNIQUE_BASE_MAP)) {
    if (canon.toLowerCase() === needle) {
      return canon;
    }
  }
  return trimmed;
}

export function extractBuildStatsSnapshot(raw: unknown): Result<BuildStatsSnapshot> {
  if (!isRecord(raw)) {
    return err(
      new AppError("POE2-INVALID-ARGS", "InvalidArgs", "Build summary must be a JSON object", {
        exitCode: EXIT_CODES.INVALID_ARGS,
      }),
    );
  }
  const def = isRecord(raw.defence) ? raw.defence : undefined;
  const pick = (key: string): number | undefined =>
    readOptionalNumber(raw, key) ?? (def !== undefined ? readOptionalNumber(def, key) : undefined);

  return ok({
    FireResist: pick("FireResist"),
    ColdResist: pick("ColdResist"),
    LightningResist: pick("LightningResist"),
    FireOvercap: pick("FireOvercap"),
    ColdOvercap: pick("ColdOvercap"),
    LightningOvercap: pick("LightningOvercap"),
    ChaosResist: pick("ChaosResist"),
    PhysicalMaximumHitTaken: pick("PhysicalMaximumHitTaken"),
    EleMaxHit: pick("EleMaxHit"),
    Life: pick("Life"),
    EnergyShield: pick("EnergyShield"),
  });
}

export function evaluateBuildWarnings(
  strategy: TabletStrategy,
  uniqueOverride: string | null,
  stats: BuildStatsSnapshot,
): readonly BuildWarning[] {
  const warnings: BuildWarning[] = [];
  const minEleRes = Math.min(
    stats.FireResist ?? 75,
    stats.ColdResist ?? 75,
    stats.LightningResist ?? 75,
  );
  const minOvercap = Math.min(
    stats.FireOvercap ?? 20,
    stats.ColdOvercap ?? 20,
    stats.LightningOvercap ?? 20,
  );
  const chaosRes = stats.ChaosResist ?? 75;
  const physMaxHit = stats.PhysicalMaximumHitTaken ?? 15000;
  const eleMaxHit = stats.EleMaxHit ?? 15000;

  const isRisky = minEleRes < 75 || minOvercap < 15 || chaosRes < 50;
  if (isRisky) {
    warnings.push({
      severity: "critical",
      code: "RANDOM_MODS_BRICK_RISK",
      message:
        "Avoid 'Map has (1-2) additional random Modifiers': low overcap/chaos margin means random injected modifiers will corrupt safe Waystone regex filtering.",
    });
  }

  if (
    chaosRes < 50 &&
    (strategy === "abyss" || strategy === "xp" || uniqueOverride === "Unforeseen Consequences")
  ) {
    warnings.push({
      severity: "critical",
      code: "ABYSS_LOW_CHAOS_RES",
      message: `ChaosResist=${chaosRes.toFixed(0)}% (<50%): high lethal chaos DoT risk in Abyss / Unforeseen Consequences encounters.`,
    });
  }

  if (
    (physMaxHit < 10000 || eleMaxHit < 12000 || minEleRes < 75 || minOvercap < 15) &&
    (strategy === "boss" ||
      uniqueOverride === "Cruel Hegemony" ||
      uniqueOverride === "Season of the Hunt")
  ) {
    warnings.push({
      severity: "critical",
      code: "BOSS_LOW_MAX_HIT",
      message: `PhysMaxHit=${physMaxHit.toFixed(0)}, EleMaxHit=${eleMaxHit.toFixed(0)}: block stacking Boss +1 modifier (Cruel Hegemony) with Season of the Hunt double-unique spike.`,
    });
  }

  if (strategy === "breach" && (eleMaxHit < 12000 || physMaxHit < 10000 || minOvercap < 15)) {
    warnings.push({
      severity: "warning",
      code: "BREACH_EFFECTIVENESS_SURGE",
      message:
        "Stacked Monster Effectiveness in dense Breach encounters amplifies incoming burst; keep Elemental/Phys Max Hit and Overcap buffered.",
    });
  }

  if (strategy === "xp" && (isRisky || physMaxHit < 10000 || eleMaxHit < 12000)) {
    warnings.push({
      severity: "warning",
      code: "XP_UNSAFE_AMPLIFIERS",
      message:
        "XP guardrail: exclude '+1-2 additional random Modifiers', 'Unique Monsters +1 Rare Modifier', and high Deliriousness tablets.",
    });
  }

  return warnings;
}

export interface PlanTabletOptions {
  readonly strategy: TabletStrategy;
  readonly realm: Realm;
  readonly targetMeta: RealmMeta;
  readonly intlMeta: RealmMeta;
  readonly waystoneMods?: number | undefined;
  readonly budget?: TabletBudget | undefined;
  readonly buildSummary?: BuildStatsSnapshot | undefined;
  readonly uniqueName?: string | null | undefined;
  readonly minUses?: number | undefined;
}

export function planTablet(opts: PlanTabletOptions): TabletPlanResult {
  const waystoneMods = opts.waystoneMods ?? 6;
  const budget = opts.budget ?? "mid";
  const slots = unlockedSlotsForWaystone(waystoneMods);
  const canonUnique = canonicalUniqueName(opts.uniqueName);

  const driftWarnings: string[] = [];
  let fallbackApplied = false;

  const canonBases = STRATEGY_BASES[opts.strategy].slice(0, slots);
  if (canonUnique !== null) {
    const mappedBase = TABLET_UNIQUE_BASE_MAP[canonUnique];
    if (mappedBase !== undefined) {
      canonBases[0] = mappedBase;
    }
  }

  const recommendedLocal: string[] = [];
  let primaryLocalBase: string | null = null;
  for (let idx = 0; idx < canonBases.length; idx += 1) {
    const cb = canonBases[idx];
    if (cb === undefined) {
      continue;
    }
    const local = opts.targetMeta.canonicalToLocal.get(cb);
    if (local === undefined) {
      fallbackApplied = true;
      driftWarnings.push(
        `[1.0 Drift] Required base '${cb}' missing from ${opts.realm}_items.json; falling back to category=map.tablet filter.`,
      );
      recommendedLocal.push(cb);
    } else {
      recommendedLocal.push(local);
      if (idx === 0) {
        primaryLocalBase = local;
      }
    }
  }

  const resolvedStats: ResolvedStat[] = [];
  for (const intent of STRATEGY_INTENTS[opts.strategy]) {
    const res = resolveSemanticIntent(intent, opts.targetMeta, opts.intlMeta);
    if (res === null) {
      fallbackApplied = true;
      driftWarnings.push(
        `[1.0 Drift] Semantic intent '${intent}' resolved to 0 matches in official stats; omitted broken stat filter.`,
      );
    } else {
      resolvedStats.push(res);
    }
  }

  let minUsesApplied: number;
  if (opts.minUses !== undefined) {
    minUsesApplied = opts.minUses;
  } else if (canonUnique !== null && ONE_USE_TABLET_UNIQUES.has(canonUnique)) {
    minUsesApplied = 1;
  } else {
    minUsesApplied = 10;
  }

  const statGroups: Trade2StatGroup[] = [
    {
      type: "and",
      filters: [{ id: PSEUDO_USES_REMAINING_ID, value: { min: minUsesApplied } }],
    },
  ];
  if (resolvedStats.length > 0 && canonUnique === null) {
    const minCount = budget === "starter" ? 1 : Math.min(2, resolvedStats.length);
    statGroups.push({
      type: "count",
      value: { min: minCount },
      filters: resolvedStats.map((st) => ({ id: st.id })),
    });
  }

  const typeFilters: {
    readonly category: { readonly option: "map.tablet" };
    readonly rarity?: { readonly option: "rare" };
  } =
    budget === "endgame" && canonUnique === null
      ? { category: { option: "map.tablet" }, rarity: { option: "rare" } }
      : { category: { option: "map.tablet" } };

  let queryName: string | undefined;
  let queryType: string | undefined;
  if (canonUnique !== null) {
    const locPair = opts.targetMeta.uniqueToLocal.get(canonUnique);
    queryName = locPair !== undefined ? locPair[0] : canonUnique;
    if (locPair !== undefined) {
      queryType = locPair[1];
    } else if (primaryLocalBase !== null) {
      queryType = primaryLocalBase;
    }
  } else if (primaryLocalBase !== null) {
    queryType = primaryLocalBase;
  }

  const queryObj: SecurableTabletQueryBody = {
    status: makeSecurableStatus(),
    ...(queryName !== undefined ? { name: queryName } : {}),
    ...(queryType !== undefined ? { type: queryType } : {}),
    stats: statGroups,
    filters: { type_filters: { filters: typeFilters } },
  };

  const payload: SecurableTabletQueryPayload = {
    query: queryObj,
    sort: { price: "asc" },
  };
  const tradeUrl = encodeTrade2SearchUrl(opts.realm, opts.targetMeta.league, {
    query: payload.query,
    sort: payload.sort,
  });
  const candidates = fallbackApplied ? candidateMapStats(opts.targetMeta, opts.intlMeta, 10) : [];
  const buildWarnings =
    opts.buildSummary !== undefined
      ? evaluateBuildWarnings(opts.strategy, canonUnique, opts.buildSummary)
      : [];

  return {
    ok: true,
    game: "poe2",
    realm: opts.realm,
    league: opts.targetMeta.league,
    strategy: opts.strategy,
    budget,
    waystoneMods,
    unlockedSlots: slots,
    recommendedBases: recommendedLocal,
    uniqueOverride: canonUnique,
    minUsesApplied,
    queryPayload: payload,
    tradeUrl,
    resolvedStats,
    driftWarnings,
    candidateStats: candidates,
    buildWarnings,
    fallbackApplied,
  };
}
