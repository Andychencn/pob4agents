// SPDX-License-Identifier: GPL-3.0-only
import type {
  Trade2AuthTier,
  Trade2QueryBody,
  Trade2Realm,
  Trade2StatFilter,
  Trade2StatGroup,
} from "@pob4agents/schema";
import { isRecord } from "../shared/guards.js";
import { buildTrade2Shortlink, lockSecurableQuery } from "./securable.js";

export const COMPLEXITY_BUDGET_AUTH = 160;
export const COMPLEXITY_BUDGET_GUEST = 45;
export const MAX_FILTERS_PER_COUNT_GROUP = 30;
export const MAX_SHARDS_PER_COMMAND = 4;

export interface ComplexityEstimate {
  readonly estimated: number;
  readonly hasWeightGroup: boolean;
  readonly breakdown: Readonly<Record<string, number>>;
}

function countScalarFilters(filters: unknown): {
  readonly scalarCost: number;
  readonly collapseCost: number;
} {
  if (!isRecord(filters)) {
    return { scalarCost: 0, collapseCost: 0 };
  }
  let scalarCost = 0;
  let collapseCost = 0;
  for (const [groupKey, groupVal] of Object.entries(filters)) {
    if (!isRecord(groupVal) || !isRecord(groupVal.filters)) {
      continue;
    }
    for (const [k, v] of Object.entries(groupVal.filters)) {
      if (v === undefined || v === null) {
        continue;
      }
      if (groupKey === "trade_filters" && k === "collapse") {
        collapseCost += 1;
      } else {
        scalarCost += 3;
      }
    }
  }
  return { scalarCost, collapseCost };
}

/**
 * Conservative static Trade2 query complexity estimator calibrated against live GGG responses.
 */
export function estimateQueryComplexity(body: Trade2QueryBody): ComplexityEstimate {
  const breakdown: Record<string, number> = { base: 2 };
  let total = 2;

  if (body.query.name !== undefined && body.query.name.length > 0) {
    breakdown.name = 3;
    total += 3;
  }
  if (body.query.type !== undefined && body.query.type.length > 0) {
    breakdown.type = 3;
    total += 3;
  }
  if (body.query.term !== undefined && body.query.term.length > 0) {
    breakdown.term = 3;
    total += 3;
  }

  const { scalarCost, collapseCost } = countScalarFilters(body.query.filters);
  if (scalarCost > 0) {
    breakdown.filters = scalarCost;
    total += scalarCost;
  }
  if (collapseCost > 0) {
    breakdown.collapse = collapseCost;
    total += collapseCost;
  }

  let hasWeightGroup = false;
  let statsTotal = 0;
  for (const grp of body.query.stats ?? []) {
    if (grp.disabled === true || grp.filters.length === 0) {
      continue;
    }
    const isWeight = grp.type === "weight";
    if (isWeight) {
      hasWeightGroup = true;
    }
    let grpCost = isWeight ? 54 : 2;
    for (const f of grp.filters) {
      if (f.disabled === true) {
        continue;
      }
      const isPseudo = f.id.startsWith("pseudo.");
      grpCost += isWeight ? (isPseudo ? 6 : 4) : isPseudo ? 5 : 4;
    }
    statsTotal += grpCost;
  }
  if (statsTotal > 0) {
    breakdown.stats = statsTotal;
    total += statsTotal;
  }

  return { estimated: total, hasWeightGroup, breakdown };
}

function trimWeightGroupToBudget(body: Trade2QueryBody, budget: number): Trade2QueryBody {
  let current = lockSecurableQuery(body);
  while (estimateQueryComplexity(current).estimated > budget) {
    const groups = current.query.stats ?? [];
    const wIdx = groups.findIndex((g) => g.type === "weight" && g.filters.length > 1);
    if (wIdx < 0) {
      break;
    }
    const target = groups[wIdx];
    if (target === undefined) {
      break;
    }
    const sorted = [...target.filters].sort(
      (a, b) => (b.value?.weight ?? 0) - (a.value?.weight ?? 0),
    );
    const trimmed = sorted.slice(0, sorted.length - 1);
    const nextGroups: Trade2StatGroup[] = groups.map((g, i) =>
      i === wIdx ? { ...g, filters: trimmed } : g,
    );
    current = lockSecurableQuery({
      ...current,
      query: { ...current.query, stats: nextGroups },
    });
  }
  return current;
}

export interface DualModePreparedQuery {
  readonly mode: "auth_l1" | "guest_l1" | "l0_only";
  readonly liveQuery: Trade2QueryBody | null;
  readonly l0Query: Trade2QueryBody;
  readonly l0Shortlink: string;
  readonly complexity: ComplexityEstimate;
  readonly localWeights: Readonly<Record<string, number>>;
}

/**
 * Dual-mode L1/L0 preflight:
 * - Auth L1 (`authTier === "auth"`): preserves `weight` group trimmed to `<= 160` complexity.
 * - Guest L1 (`authTier === "guest"`): NEVER sends `weight` group; converts top-K weighted stats
 *   (`K <= 6`) into `type: "count"` within `<= 45` complexity, preserves `loadBearingGear` `and` group,
 *   extracts `localWeights` for local 24-dim reranking, AND builds full L0 `weight` shortlink.
 * - L0 only (`authTier === "none"`): zero live query, returns full L0 `securable` shortlink.
 */
export function prepareDualModeQuery(
  body: Trade2QueryBody,
  options: {
    readonly realm: Trade2Realm;
    readonly league: string;
    readonly authTier: Trade2AuthTier;
    readonly guestTopK?: number | undefined;
  },
): DualModePreparedQuery {
  const locked = lockSecurableQuery(body);
  const authTrimmed = trimWeightGroupToBudget(locked, COMPLEXITY_BUDGET_AUTH);
  const l0Built = buildTrade2Shortlink(options.realm, options.league, authTrimmed);

  // Extract weight map for local reranking regardless of mode.
  const localWeights: Record<string, number> = {};
  for (const grp of authTrimmed.query.stats ?? []) {
    if (grp.type === "weight") {
      for (const f of grp.filters) {
        if ((f.value?.weight ?? 0) > 0) {
          localWeights[f.id] = f.value?.weight ?? 0;
        }
      }
    }
  }

  if (options.authTier === "none") {
    return {
      mode: "l0_only",
      liveQuery: null,
      l0Query: l0Built.queryPayload,
      l0Shortlink: l0Built.url,
      complexity: estimateQueryComplexity(authTrimmed),
      localWeights,
    };
  }

  if (options.authTier === "auth") {
    return {
      mode: "auth_l1",
      liveQuery: authTrimmed,
      l0Query: l0Built.queryPayload,
      l0Shortlink: l0Built.url,
      complexity: estimateQueryComplexity(authTrimmed),
      localWeights,
    };
  }

  // Guest L1: strictly ZERO weight groups and complexity <= 45!
  const nonWeightGroups = (locked.query.stats ?? []).filter((g) => g.type !== "weight");
  const rankedWeights = Object.entries(localWeights).sort((a, b) => b[1] - a[1]);
  let k = Math.min(options.guestTopK ?? 6, rankedWeights.length);

  const buildGuestCandidate = (
    takeK: number,
    keepAnd: readonly Trade2StatGroup[],
  ): Trade2QueryBody => {
    const groups: Trade2StatGroup[] = [...keepAnd];
    if (takeK > 0) {
      const picked = rankedWeights.slice(0, takeK).map(([id]): Trade2StatFilter => ({ id }));
      groups.push({
        type: "count",
        value: { min: Math.min(2, picked.length) },
        filters: picked,
      });
    }
    return lockSecurableQuery({
      query: {
        ...locked.query,
        stats: groups,
      },
      sort: { price: "asc" },
    });
  };

  let guestQuery = buildGuestCandidate(k, nonWeightGroups);
  while (k > 1 && estimateQueryComplexity(guestQuery).estimated > COMPLEXITY_BUDGET_GUEST) {
    k -= 1;
    guestQuery = buildGuestCandidate(k, nonWeightGroups);
  }
  if (estimateQueryComplexity(guestQuery).estimated > COMPLEXITY_BUDGET_GUEST && k === 1) {
    guestQuery = buildGuestCandidate(0, nonWeightGroups);
  }

  return {
    mode: "guest_l1",
    liveQuery: guestQuery,
    l0Query: l0Built.queryPayload,
    l0Shortlink: l0Built.url,
    complexity: estimateQueryComplexity(guestQuery),
    localWeights,
  };
}

export interface ShardedCandidatePlan {
  readonly liveShards: readonly Trade2QueryBody[];
  readonly overflowL0Shortlinks: readonly string[];
  readonly totalShardsNeeded: number;
  readonly cappedAtMaxShards: boolean;
}

/**
 * Stage 3 deterministic OR/`count` sharder (e.g. `#14` special jewels with > 30 candidates).
 * Hard-caps live L1 shards at `MAX_SHARDS_PER_COMMAND = 4` (E-02) and returns overflow shards as L0 links.
 */
export function shardCountCandidates(options: {
  readonly baseQuery: Trade2QueryBody;
  readonly candidates: readonly Trade2StatFilter[];
  readonly minMatch: number;
  readonly realm: Trade2Realm;
  readonly league: string;
  readonly authTier: Trade2AuthTier;
  readonly maxShards?: number | undefined;
}): ShardedCandidatePlan {
  const budget = options.authTier === "auth" ? COMPLEXITY_BUDGET_AUTH : COMPLEXITY_BUDGET_GUEST;
  const maxShards = Math.max(
    1,
    Math.min(MAX_SHARDS_PER_COMMAND, options.maxShards ?? MAX_SHARDS_PER_COMMAND),
  );
  const lockedBase = lockSecurableQuery(options.baseQuery);
  const baseCost = estimateQueryComplexity(lockedBase).estimated;
  const perFilterCost = options.candidates.some((c) => c.id.startsWith("pseudo.")) ? 5 : 4;
  const rawCap = Math.floor((budget - baseCost - 2) / perFilterCost);
  const shardCap = Math.max(1, Math.min(MAX_FILTERS_PER_COUNT_GROUP, rawCap));

  const allQueries: Trade2QueryBody[] = [];
  for (let i = 0; i < options.candidates.length; i += shardCap) {
    const chunk = options.candidates.slice(i, i + shardCap);
    const existingStats = lockedBase.query.stats ?? [];
    allQueries.push(
      lockSecurableQuery({
        ...lockedBase,
        query: {
          ...lockedBase.query,
          stats: [
            ...existingStats,
            {
              type: "count",
              value: { min: Math.max(1, Math.min(options.minMatch, chunk.length)) },
              filters: chunk,
            },
          ],
        },
        sort: lockedBase.sort ?? { price: "asc" },
      }),
    );
  }

  const liveShards = options.authTier === "none" ? [] : allQueries.slice(0, maxShards);
  const overflowQueries = options.authTier === "none" ? allQueries : allQueries.slice(maxShards);
  const overflowL0Shortlinks = overflowQueries.map(
    (q) => buildTrade2Shortlink(options.realm, options.league, q, { format: "gzip_path" }).url,
  );

  return {
    liveShards,
    overflowL0Shortlinks,
    totalShardsNeeded: allQueries.length,
    cappedAtMaxShards: allQueries.length > maxShards,
  };
}
