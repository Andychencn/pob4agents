// SPDX-License-Identifier: GPL-3.0-only
import { encodeTrade2SearchUrl, makeSecurableStatus, type Realm } from "../shared/guards.js";
import {
  RELIC_R10_DISCLOSURE,
  type RelicAffixValidationResult,
  type RelicPoolItem,
  type RelicShapeKey,
  type RelicShapeSpec,
  type RelicTradeQueryResult,
  SEKHEMA_RELIC_SHAPES,
  type SecurableRelicQueryPayload,
} from "./types.js";

export function findRelicShape(
  width: number,
  height: number,
  shapes: readonly RelicShapeSpec[] = SEKHEMA_RELIC_SHAPES,
): RelicShapeSpec | null {
  for (const spec of shapes) {
    if (spec.width === width && spec.height === height) {
      return spec;
    }
  }
  return null;
}

export function findRelicShapeByKey(
  key: RelicShapeKey,
  shapes: readonly RelicShapeSpec[] = SEKHEMA_RELIC_SHAPES,
): RelicShapeSpec | null {
  for (const spec of shapes) {
    if (spec.key === key) {
      return spec;
    }
  }
  return null;
}

export function localizedRelicBase(spec: RelicShapeSpec, realm: Realm): string {
  if (realm === "tw") {
    return spec.twBase;
  }
  if (realm === "cn") {
    return spec.cnBase;
  }
  return spec.intlBase;
}

export interface ValidateRelicAffixOptions {
  readonly shapes?: readonly RelicShapeSpec[] | undefined;
  readonly maxMods?: number | undefined;
}

export function validateRelicAffixes(
  relic: RelicPoolItem,
  options: ValidateRelicAffixOptions = {},
): RelicAffixValidationResult {
  const shapes = options.shapes ?? SEKHEMA_RELIC_SHAPES;
  const maxMods = options.maxMods ?? 2;
  const issues: string[] = [];

  const shape = findRelicShape(relic.width, relic.height, shapes);
  if (shape === null) {
    issues.push(
      `Unsupported Sekhema relic geometry ${relic.width}x${relic.height} for '${relic.id}' (no rotation allowed).`,
    );
    return {
      valid: false,
      shapeKey: null,
      issues,
      weightDisclosure: RELIC_R10_DISCLOSURE,
    };
  }

  const allowedTagSet = new Set(shape.allowedTags);
  for (const tag of relic.tags) {
    if (!allowedTagSet.has(tag)) {
      issues.push(
        `Tag '${tag}' is outside the size-isolated affix pool for ${shape.key} (${shape.intlBase}, ${shape.width}x${shape.height}).`,
      );
    }
  }

  if (relic.mods !== undefined && relic.mods.length > maxMods) {
    issues.push(
      `Relic '${relic.id}' has ${relic.mods.length} mods exceeding magic relic cap (${maxMods}).`,
    );
  }

  return {
    valid: issues.length === 0,
    shapeKey: shape.key,
    issues,
    weightDisclosure: RELIC_R10_DISCLOSURE,
  };
}

export interface RelicStatFilterInput {
  readonly id: string;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
}

export interface BuildRelicTradeQueryOptions {
  readonly realm: Realm;
  readonly league: string;
  readonly shapeKey?: RelicShapeKey | undefined;
  readonly statFilters?: readonly RelicStatFilterInput[] | undefined;
  readonly minMatchCount?: number | undefined;
  readonly maxPrice?: number | undefined;
  readonly priceCurrency?: "exalted" | "chaos" | "divine" | undefined;
  readonly shapes?: readonly RelicShapeSpec[] | undefined;
}

export function buildRelicTradeQuery(opts: BuildRelicTradeQueryOptions): RelicTradeQueryResult {
  const shapes = opts.shapes ?? SEKHEMA_RELIC_SHAPES;
  const spec = opts.shapeKey !== undefined ? findRelicShapeByKey(opts.shapeKey, shapes) : null;
  const localBase = spec !== null ? localizedRelicBase(spec, opts.realm) : null;

  const filters = (opts.statFilters ?? []).map((sf) => {
    const val: { min?: number; max?: number } = {};
    if (sf.min !== undefined) {
      val.min = sf.min;
    }
    if (sf.max !== undefined) {
      val.max = sf.max;
    }
    return Object.keys(val).length > 0 ? { id: sf.id, value: val } : { id: sf.id };
  });

  const statGroups: Array<{
    readonly type: "and" | "count";
    readonly value?: { readonly min: number };
    readonly filters: readonly {
      readonly id: string;
      readonly value?: { readonly min?: number; readonly max?: number };
    }[];
  }> = [];

  if (filters.length > 0) {
    if (opts.minMatchCount !== undefined && opts.minMatchCount < filters.length) {
      statGroups.push({
        type: "count",
        value: { min: Math.max(1, opts.minMatchCount) },
        filters,
      });
    } else {
      statGroups.push({
        type: "and",
        filters,
      });
    }
  }

  const tradeFilters =
    opts.maxPrice !== undefined && opts.maxPrice > 0
      ? {
          trade_filters: {
            filters: {
              price: {
                max: opts.maxPrice,
                ...(opts.priceCurrency !== undefined ? { option: opts.priceCurrency } : {}),
              },
            },
          },
        }
      : {};

  const queryPayload: SecurableRelicQueryPayload = {
    query: {
      status: makeSecurableStatus(),
      ...(localBase !== null ? { type: localBase } : {}),
      stats: statGroups,
      filters: {
        type_filters: {
          filters: {
            category: { option: "sanctum.relic" },
          },
        },
        ...tradeFilters,
      },
    },
    sort: { price: "asc" },
  };

  const tradeUrl = encodeTrade2SearchUrl(opts.realm, opts.league, {
    query: queryPayload.query,
    sort: queryPayload.sort,
  });

  return {
    ok: true,
    game: "poe2",
    realm: opts.realm,
    league: opts.league,
    shapeKey: spec !== null ? spec.key : null,
    localBase,
    queryPayload,
    tradeUrl,
    weightDisclosure: RELIC_R10_DISCLOSURE,
  };
}
