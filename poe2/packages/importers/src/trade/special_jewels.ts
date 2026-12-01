// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES } from "@pob4agents/core";
import type {
  Trade2Currency,
  Trade2QueryBody,
  Trade2Realm,
  Trade2StatFilter,
} from "@pob4agents/schema";
import { applyTradeFilters, buildTrade2Shortlink, lockSecurableQuery } from "./securable.js";

/**
 * Critical PoE2 Trade2 stat_id domain distinction:
 * - Amulet instillation: `enchant.stat_2954116742|<hash>`
 * - Megalomaniac unique jewel: `explicit.stat_2954116742|<hash>` (NEVER `enchant`!)
 * All literal `|` composite stat_ids MUST be preserved intact.
 */
export const MEGALOMANIAC_ALLOCATES_PREFIX = "explicit.stat_2954116742|" as const;
export const AMULET_ANOINT_PREFIX = "enchant.stat_2954116742|" as const;
export const FROM_NOTHING_KEYSTONE_PREFIX = "explicit.stat_2422708892|" as const;
export const CONTROLLED_METAMORPHOSIS_RING_PREFIX = "explicit.stat_3642528642|" as const;
export const TIMELOST_RADIUS_PREFIX = "explicit.stat_3891355829|" as const;
export const TIMELESS_CONQUEROR_PREFIX = "explicit.stat_3418580811|" as const;

export const TIMELESS_CONQUEROR_OPTIONS = {
  Vorana: 21,
  Medved: 22,
  Olroth: 23,
} as const;

export type TimelessConqueror = keyof typeof TIMELESS_CONQUEROR_OPTIONS;

export interface SpecialJewelQueryResult {
  readonly jewelKind:
    | "megalomaniac"
    | "from_nothing"
    | "controlled_metamorphosis"
    | "time_lost"
    | "timeless";
  readonly queryPayload: Trade2QueryBody;
  readonly tradeUrl: string;
  readonly r01Disclosure?: string | undefined;
}

export interface SpecialJewelCommonOptions {
  readonly realm: Trade2Realm;
  readonly league: string;
  readonly localizedUniqueName?: string | undefined;
  readonly localizedBaseType?: string | undefined;
  readonly budget?: number | undefined;
  readonly currency?: Trade2Currency | undefined;
  readonly maxLevel?: number | undefined;
}

function finalizeJewelQuery(
  kind: SpecialJewelQueryResult["jewelKind"],
  rawBody: Trade2QueryBody,
  options: SpecialJewelCommonOptions,
  r01Disclosure?: string | undefined,
): SpecialJewelQueryResult {
  const filtered = applyTradeFilters(rawBody, {
    budget: options.budget,
    currency: options.currency,
    maxLevel: options.maxLevel,
    collapse: true,
  });
  const built = buildTrade2Shortlink(options.realm, options.league, filtered, {
    format: "gzip_path",
  });
  return {
    jewelKind: kind,
    queryPayload: built.queryPayload,
    tradeUrl: built.url,
    ...(r01Disclosure !== undefined ? { r01Disclosure } : {}),
  };
}

/**
 * Megalomaniac query using `explicit.stat_2954116742|<hash>` (NOT `enchant`) with literal `|` preserved.
 */
export function buildMegalomaniacQuery(
  notableHashes: readonly (string | number)[],
  options: SpecialJewelCommonOptions & { readonly minMatch?: number | undefined },
): SpecialJewelQueryResult {
  const filters: Trade2StatFilter[] = notableHashes
    .map((h) => String(h).trim())
    .filter((h) => h.length > 0)
    .map((h) => ({ id: `${MEGALOMANIAC_ALLOCATES_PREFIX}${h}` }));
  if (filters.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Megalomaniac query requires at least one notable hash.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }
  const minMatch = Math.max(1, Math.min(options.minMatch ?? 2, filters.length));
  const body = lockSecurableQuery({
    query: {
      status: { option: "securable" },
      name: options.localizedUniqueName ?? (options.realm === "cn" ? "妄想症" : "Megalomaniac"),
      type: options.localizedBaseType ?? (options.realm === "cn" ? "钻石" : "Diamond"),
      stats: [{ type: "count", value: { min: minMatch }, filters }],
    },
    sort: { price: "asc" },
  });
  return finalizeJewelQuery("megalomaniac", body, options);
}

export function buildFromNothingQuery(
  keystoneHash: string | number,
  options: SpecialJewelCommonOptions,
): SpecialJewelQueryResult {
  const hash = String(keystoneHash).trim();
  if (hash.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "From Nothing query requires a keystone hash.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }
  const body = lockSecurableQuery({
    query: {
      status: { option: "securable" },
      name: options.localizedUniqueName ?? (options.realm === "cn" ? "无中生有" : "From Nothing"),
      type: options.localizedBaseType ?? (options.realm === "cn" ? "钻石" : "Diamond"),
      stats: [{ type: "and", filters: [{ id: `${FROM_NOTHING_KEYSTONE_PREFIX}${hash}` }] }],
    },
    sort: { price: "asc" },
  });
  return finalizeJewelQuery("from_nothing", body, options);
}

export function buildControlledMetamorphosisQuery(
  ringSizeOption: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8,
  options: SpecialJewelCommonOptions,
): SpecialJewelQueryResult {
  const body = lockSecurableQuery({
    query: {
      status: { option: "securable" },
      name: options.localizedUniqueName ?? "Controlled Metamorphosis",
      type: options.localizedBaseType ?? "Diamond",
      stats: [
        {
          type: "and",
          filters: [{ id: `${CONTROLLED_METAMORPHOSIS_RING_PREFIX}${ringSizeOption}` }],
        },
      ],
    },
    sort: { price: "asc" },
  });
  return finalizeJewelQuery("controlled_metamorphosis", body, options);
}

export function buildTimeLostJewelQuery(
  radiusTier: 1 | 2 | 3,
  extraStatIds: readonly string[],
  options: SpecialJewelCommonOptions,
): SpecialJewelQueryResult {
  const filters: Trade2StatFilter[] = [
    { id: `${TIMELOST_RADIUS_PREFIX}${radiusTier}` },
    ...extraStatIds.filter((s) => s.trim().length > 0).map((id) => ({ id: id.trim() })),
  ];
  const body = lockSecurableQuery({
    query: {
      status: { option: "securable" },
      ...(options.localizedBaseType !== undefined ? { type: options.localizedBaseType } : {}),
      stats: [{ type: "and", filters }],
    },
    sort: { price: "asc" },
  });
  return finalizeJewelQuery("time_lost", body, options);
}

/**
 * Timeless Jewel (`Heroic Tragedy` / `Undying Hate`) direct conqueror + explicit seed search.
 * Obeys `R-01`: NEVER fabricates notable seed LUTs; only queries explicit user seed or conqueror keystone.
 */
export function buildTimelessJewelQuery(
  conqueror: TimelessConqueror,
  options: SpecialJewelCommonOptions & { readonly seed?: number | undefined },
): SpecialJewelQueryResult {
  const optId = TIMELESS_CONQUEROR_OPTIONS[conqueror];
  const filter: Trade2StatFilter = {
    id: `${TIMELESS_CONQUEROR_PREFIX}${optId}`,
    ...(options.seed !== undefined && Number.isInteger(options.seed)
      ? { value: { min: options.seed, max: options.seed } }
      : {}),
  };
  const body = lockSecurableQuery({
    query: {
      status: { option: "securable" },
      ...(options.localizedUniqueName !== undefined ? { name: options.localizedUniqueName } : {}),
      stats: [{ type: "and", filters: [filter] }],
    },
    sort: { price: "asc" },
  });
  return finalizeJewelQuery(
    "timeless",
    body,
    options,
    "R-01: Queried by official conqueror/seed filter only; unverified PoE2 Timeless notable seed LUTs are intentionally not fabricated.",
  );
}
