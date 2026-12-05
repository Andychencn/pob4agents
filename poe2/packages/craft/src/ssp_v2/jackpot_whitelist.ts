// SPDX-License-Identifier: GPL-3.0-only
/**
 * Pure isomorphic parser & matcher for the standalone high-value crafting byproduct
 * whitelist (`assets/data/craft_jackpot_whitelist.json`).
 * Enforces strict patch matching, unique IDs, known baseSlugs, finite bounds, minRarity,
 * and classification-only SSOT defaults (no hardcoded market prices).
 * Zero `any`, zero `node:*`.
 */

import {
  AppError,
  EXIT_CODES,
  echoArg,
  err,
  isRecord,
  ok,
  ownValue,
  type Result,
} from "@pob4agents/core";
import type { ModEntry, TargetSpec } from "../types.js";
import type {
  JackpotValuationSource,
  JackpotWhitelistDoc,
  JackpotWhitelistEntry,
} from "./types.js";

function readStringArray(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.trim().length === 0) return null;
    out.push(item.trim());
  }
  return out;
}

export interface ParseJackpotWhitelistOptions {
  readonly expectedPatch?: string | undefined;
  readonly knownBaseSlugs?: ReadonlySet<string> | undefined;
  readonly knownFamiliesBySlug?: ReadonlyMap<string, ReadonlySet<string>> | undefined;
}

function parseEntry(
  raw: unknown,
  idx: number,
  knownBaseSlugs?: ReadonlySet<string>,
  knownFamiliesBySlug?: ReadonlyMap<string, ReadonlySet<string>>,
): Result<JackpotWhitelistEntry> {
  if (!isRecord(raw)) {
    return err(
      new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Jackpot whitelist entries[${idx}] must be an object.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      ),
    );
  }
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const label = typeof raw.label === "string" ? raw.label.trim() : "";
  const baseSlugs = readStringArray(raw.baseSlugs);
  const requiredFamilies = readStringArray(raw.requiredFamilies);
  const minRarityRaw = raw.minRarity;
  const minRarity = minRarityRaw === "RARE" ? "RARE" : minRarityRaw === "MAGIC" ? "MAGIC" : null;
  const matchModeRaw = raw.matchMode ?? "any";
  const matchMode = matchModeRaw === "any" ? "any" : matchModeRaw === "all" ? "all" : null;
  let maxDisplayTier = 1;
  if (raw.maxDisplayTier !== undefined) {
    if (
      typeof raw.maxDisplayTier !== "number" ||
      !Number.isInteger(raw.maxDisplayTier) ||
      raw.maxDisplayTier < 1 ||
      raw.maxDisplayTier > 12
    ) {
      return err(
        new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Jackpot whitelist entries[${idx}] (id=${JSON.stringify(id)}) has invalid maxDisplayTier (must be an integer in [1, 12]).`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    }
    maxDisplayTier = raw.maxDisplayTier;
  }

  let estimatedResaleEx: number | undefined;
  if (raw.estimatedResaleEx !== undefined) {
    if (
      typeof raw.estimatedResaleEx !== "number" ||
      !Number.isFinite(raw.estimatedResaleEx) ||
      raw.estimatedResaleEx < 0
    ) {
      return err(
        new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Jackpot whitelist entries[${idx}] (id=${JSON.stringify(id)}) has invalid estimatedResaleEx.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    }
    estimatedResaleEx = raw.estimatedResaleEx;
  }

  if (
    id.length === 0 ||
    label.length === 0 ||
    baseSlugs === null ||
    baseSlugs.length === 0 ||
    requiredFamilies === null ||
    requiredFamilies.length === 0 ||
    minRarity === null ||
    matchMode === null ||
    !Number.isInteger(maxDisplayTier) ||
    maxDisplayTier < 1
  ) {
    return err(
      new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Malformed jackpot whitelist entry at entries[${idx}] (id=${JSON.stringify(id)}).`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      ),
    );
  }

  if (matchMode === "all" && requiredFamilies.length > 1) {
    return err(
      new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Jackpot whitelist entries[${idx}] (id=${JSON.stringify(id)}) uses matchMode="all" with ${requiredFamilies.length} families, which single-roll byproduct matching cannot verify.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      ),
    );
  }

  if (knownBaseSlugs !== undefined) {
    const unknownSlugs = baseSlugs.filter((s) => !knownBaseSlugs.has(s));
    if (unknownSlugs.length > 0) {
      return err(
        new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Jackpot whitelist entries[${idx}] (id=${JSON.stringify(id)}) references unknown baseSlugs: ${unknownSlugs.join(", ")}.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    }
  }

  if (knownFamiliesBySlug !== undefined) {
    const unknownFamilies = requiredFamilies.filter((fam) => {
      for (const slug of baseSlugs) {
        if (knownFamiliesBySlug.get(slug)?.has(fam) === true) return false;
      }
      return true;
    });
    if (unknownFamilies.length > 0) {
      return err(
        new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Jackpot whitelist entries[${idx}] (id=${JSON.stringify(id)}) references unknown requiredFamilies for [${baseSlugs.join(", ")}]: ${unknownFamilies.join(", ")}.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    }
  }

  return ok({
    id,
    baseSlugs,
    label,
    minRarity,
    requiredFamilies,
    matchMode,
    maxDisplayTier,
    ...(estimatedResaleEx !== undefined ? { estimatedResaleEx } : {}),
  });
}

export function parseJackpotWhitelistDoc(
  raw: unknown,
  options?: ParseJackpotWhitelistOptions,
): Result<JackpotWhitelistDoc> {
  if (!isRecord(raw) || !Array.isArray(raw.entries)) {
    return err(
      new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "Jackpot whitelist must be a JSON object containing an 'entries' array.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      ),
    );
  }
  const schemaVersion = typeof raw.schemaVersion === "number" ? raw.schemaVersion : 2;
  const patch = typeof raw.patch === "string" ? raw.patch.trim() : "";
  if (patch.length === 0) {
    return err(
      new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "Jackpot whitelist must declare a non-empty 'patch' field.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      ),
    );
  }
  if (options?.expectedPatch !== undefined && patch !== options.expectedPatch) {
    return err(
      new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Jackpot whitelist patch '${patch}' does not match active crafting data patch '${options.expectedPatch}'.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      ),
    );
  }

  let haircut = 1.0;
  if (raw.defaultResaleHaircut !== undefined) {
    if (
      typeof raw.defaultResaleHaircut !== "number" ||
      !Number.isFinite(raw.defaultResaleHaircut) ||
      raw.defaultResaleHaircut <= 0 ||
      raw.defaultResaleHaircut > 1
    ) {
      return err(
        new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          "Jackpot whitelist defaultResaleHaircut must be a finite number in (0, 1].",
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    }
    haircut = raw.defaultResaleHaircut;
  }

  let minNet = 0.05;
  if (raw.minNetRestartCostEx !== undefined) {
    if (
      typeof raw.minNetRestartCostEx !== "number" ||
      !Number.isFinite(raw.minNetRestartCostEx) ||
      raw.minNetRestartCostEx <= 0
    ) {
      return err(
        new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          "Jackpot whitelist minNetRestartCostEx must be a finite positive number.",
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    }
    minNet = raw.minNetRestartCostEx;
  }

  const notes = typeof raw.notes === "string" ? raw.notes : "";
  const entries: JackpotWhitelistEntry[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.entries.length; i += 1) {
    const parsed = parseEntry(
      raw.entries[i],
      i,
      options?.knownBaseSlugs,
      options?.knownFamiliesBySlug,
    );
    if (!parsed.ok) return parsed;
    if (seen.has(parsed.value.id)) {
      return err(
        new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Duplicate jackpot whitelist entry id '${parsed.value.id}'.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        ),
      );
    }
    seen.add(parsed.value.id);
    entries.push(parsed.value);
  }

  return ok({
    schemaVersion,
    patch,
    defaultResaleHaircut: haircut,
    minNetRestartCostEx: minNet,
    notes,
    entries,
  });
}

export interface CompiledJackpotPool {
  readonly enabled: boolean;
  readonly valuationSource: JackpotValuationSource;
  readonly activeEntryCount: number;
  readonly jackpotModIds: ReadonlySet<string>;
  /** Highest user-assumed resale Ex for each mod when rolled onto a MAGIC item. */
  readonly magicResaleByModId: ReadonlyMap<string, number>;
  /** Highest user-assumed resale Ex for each mod when rolled onto a RARE item. */
  readonly rareResaleByModId: ReadonlyMap<string, number>;
  readonly haircut: number;
  readonly minNetRestartCostEx: number;
}

/**
 * Compile whitelist entries matching `baseSlug` into a fast lookup of non-target modIds.
 * Without user-supplied resale values (`resaleOverridesEx` or custom `estimatedResaleEx`),
 * operates in `classification_only` mode (zero fabricated cost discounts).
 */
export function compileJackpotPoolForBase(
  doc: JackpotWhitelistDoc | null | undefined,
  enabled: boolean,
  baseSlug: string,
  normalPool: readonly ModEntry[],
  allTargets: readonly TargetSpec[],
  resaleOverridesEx?: Readonly<Record<string, number>> | null,
  expectedPatch?: string | null,
): CompiledJackpotPool {
  const empty: CompiledJackpotPool = {
    enabled: false,
    valuationSource: "none",
    activeEntryCount: 0,
    jackpotModIds: new Set<string>(),
    magicResaleByModId: new Map<string, number>(),
    rareResaleByModId: new Map<string, number>(),
    haircut: 1.0,
    minNetRestartCostEx: 0.05,
  };
  if (!enabled || doc === null || doc === undefined) {
    if (
      resaleOverridesEx !== undefined &&
      resaleOverridesEx !== null &&
      Object.keys(resaleOverridesEx).length > 0
    ) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "jackpotResaleOverridesEx requires enableJackpot=true and a valid jackpotWhitelist document.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    return empty;
  }

  if (expectedPatch !== undefined && expectedPatch !== null && doc.patch !== expectedPatch) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Jackpot whitelist patch '${echoArg(doc.patch)}' does not match solver patch '${expectedPatch}'.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  if (resaleOverridesEx !== undefined && resaleOverridesEx !== null) {
    const validIds = new Set(doc.entries.map((e) => e.id));
    for (const key of Object.keys(resaleOverridesEx)) {
      if (!validIds.has(key)) {
        const sampleIds = [...validIds].slice(0, 6).join(", ");
        throw new AppError(
          "POE2-INVALID-ARGS",
          "InvalidArgs",
          `Unknown --jackpot-resale entry id '${echoArg(key)}'. Valid whitelist ids include: ${sampleIds}.`,
          { exitCode: EXIT_CODES.INVALID_ARGS },
        );
      }
    }
  }

  const targetIds = new Set<string>();
  for (const t of allTargets) {
    for (const mid of t.matchingModIds) {
      targetIds.add(mid);
    }
  }

  if (
    !Number.isFinite(doc.minNetRestartCostEx) ||
    doc.minNetRestartCostEx <= 0 ||
    !Number.isFinite(doc.defaultResaleHaircut) ||
    doc.defaultResaleHaircut <= 0 ||
    doc.defaultResaleHaircut > 1
  ) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Jackpot whitelist requires finite minNetRestartCostEx > 0 and defaultResaleHaircut in (0, 1] (got floor=${doc.minNetRestartCostEx}, haircut=${doc.defaultResaleHaircut}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const matchingEntries = doc.entries.filter((e) => e.baseSlugs.includes(baseSlug));
  if (matchingEntries.length === 0) {
    return empty;
  }

  for (const entry of matchingEntries) {
    if (entry.matchMode === "all" && entry.requiredFamilies.length > 1) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Jackpot whitelist entry '${entry.id}' uses matchMode="all" with ${entry.requiredFamilies.length} requiredFamilies, which single-step hypergraph liquidation cannot verify; use matchMode="any" or a single requiredFamily.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
  }

  const jackpotModIds = new Set<string>();
  const magicResaleByModId = new Map<string, number>();
  const rareResaleByModId = new Map<string, number>();
  let anyPositiveResale = false;

  for (const entry of matchingEntries) {
    const override =
      resaleOverridesEx !== undefined && resaleOverridesEx !== null
        ? ownValue(resaleOverridesEx, entry.id)
        : undefined;
    const effResale =
      override !== undefined && Number.isFinite(override) && override >= 0
        ? override
        : (entry.estimatedResaleEx ?? 0);
    const famSet = new Set(entry.requiredFamilies);
    for (const m of normalPool) {
      if (targetIds.has(m.modId)) continue;
      if (m.displayTier > entry.maxDisplayTier) continue;
      const matchesFam = m.families.some((f) => famSet.has(f)) || famSet.has(m.familyId);
      if (!matchesFam) continue;
      jackpotModIds.add(m.modId);
      if (effResale > 0) {
        anyPositiveResale = true;
        // RARE is eligible for both MAGIC-min and RARE-min rules
        const prevRare = rareResaleByModId.get(m.modId) ?? 0;
        if (effResale > prevRare) {
          rareResaleByModId.set(m.modId, effResale);
        }
        if (entry.minRarity === "MAGIC") {
          const prevMagic = magicResaleByModId.get(m.modId) ?? 0;
          if (effResale > prevMagic) {
            magicResaleByModId.set(m.modId, effResale);
          }
        }
      }
    }
  }

  return {
    enabled: jackpotModIds.size > 0,
    valuationSource:
      jackpotModIds.size === 0
        ? "none"
        : anyPositiveResale
          ? "user_assumption"
          : "classification_only",
    activeEntryCount: matchingEntries.length,
    jackpotModIds,
    magicResaleByModId,
    rareResaleByModId,
    haircut: doc.defaultResaleHaircut,
    minNetRestartCostEx: doc.minNetRestartCostEx,
  };
}

/**
 * Compute strictly positive net restart cost after liquidating a byproduct hit.
 * Enforces `>= minNetRestartCostEx` to guarantee zero negative-cost cycles in the hypergraph.
 */
export function computeJackpotNetRestartCost(
  baseCostEx: number,
  estimatedResaleEx: number,
  haircut: number,
  minNetRestartCostEx: number,
): number {
  const net = baseCostEx - haircut * estimatedResaleEx;
  return Math.max(minNetRestartCostEx, net);
}
