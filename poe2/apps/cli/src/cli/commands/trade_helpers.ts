// SPDX-License-Identifier: GPL-3.0-only
import type { SecurableMarketPricer, SecurablePriceQuote } from "@pob4agents/analyzer";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import {
  assertNoCookieCliArgs,
  createNetHttpClient,
  createTrade2AuthProvider,
  createTrade2Client,
  isOfflineEnv,
  lockSecurableQuery,
  priceSingleItem,
  type Trade2AuthProvider,
  type Trade2Client,
} from "@pob4agents/importers";
import {
  TRADE2_LOCKED_STATUS,
  type Trade2Currency,
  type Trade2QueryBody,
  type Trade2Realm,
} from "@pob4agents/schema";
import { loadTrade2MetaBundle } from "../data_loader.js";
import type { CliCommandContext } from "../types.js";

export interface CliTrade2Session {
  readonly authProvider: Trade2AuthProvider;
  readonly client: Trade2Client;
  readonly offline: boolean;
}

export function isEffectiveOffline(ctx: CliCommandContext): boolean {
  return ctx.flags.offline || isOfflineEnv(ctx.env);
}

export function parseTrade2RealmFlag(raw: string | undefined): Trade2Realm {
  const low = (raw ?? "intl").trim().toLowerCase();
  if (low === "intl" || low === "tw" || low === "cn") {
    return low;
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    `Unsupported --realm '${raw ?? ""}' (expected intl|tw|cn).`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

export function parseTrade2CurrencyFlag(raw: string | undefined): Trade2Currency {
  const low = (raw ?? "exalted").trim().toLowerCase();
  if (low === "exalted" || low === "chaos" || low === "divine") {
    return low;
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    `Unsupported --currency '${raw ?? ""}' (expected exalted|chaos|divine).`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

/**
 * Single CLI gateway into `@pob4agents/importers` `auth_guard.ts`.
 * `apps/cli` NEVER reads `POB2_POESESSID` / `POB2_POE_COOKIE` / `POB2_CN_POESESSID` directly
 * and only observes `authTier` through `Trade2AuthProvider`.
 */
export function createCliTrade2Session(ctx: CliCommandContext): CliTrade2Session {
  assertNoCookieCliArgs(ctx.rawArgv);
  const offline = isEffectiveOffline(ctx);
  const targetEnv: NodeJS.ProcessEnv = ctx.env === process.env ? process.env : { ...ctx.env };
  const authProvider = createTrade2AuthProvider({
    env: targetEnv,
    purgeEnv: true,
  });
  const httpClient = createNetHttpClient({
    env: targetEnv,
    offline,
  });
  const client = createTrade2Client({
    authProvider,
    httpClient,
  });
  return { authProvider, client, offline };
}

export function resolveDefaultLeagueForRealm(
  ctx: CliCommandContext,
  realm: Trade2Realm,
  explicitLeague?: string | undefined,
  metaDir?: string | undefined,
): string {
  if (explicitLeague !== undefined && explicitLeague.trim().length > 0) {
    return explicitLeague.trim();
  }
  try {
    const bundle = loadTrade2MetaBundle(realm, {
      metaDir: metaDir ?? ctx.options.metaDir,
      cwd: ctx.cwd,
      env: ctx.env,
    });
    if (bundle.targetMeta.league.trim().length > 0) {
      return bundle.targetMeta.league.trim();
    }
  } catch {
    // Fallback when offline Trade2 metadata fixtures are unavailable.
  }
  return "Standard";
}

const SLOT_TO_CATEGORY: Readonly<Record<string, string>> = {
  helmet: "armour.helmet",
  "body armour": "armour.chest",
  gloves: "armour.gloves",
  boots: "armour.boots",
  amulet: "accessory.amulet",
  "ring 1": "accessory.ring",
  "ring 2": "accessory.ring",
  belt: "accessory.belt",
  "weapon 1": "weapon",
  "weapon 2": "armour.shield",
};

export function buildBasicSecurableQuery(options: {
  readonly slot?: string | undefined;
  readonly type?: string | undefined;
  readonly name?: string | undefined;
}): Trade2QueryBody {
  const category =
    options.slot !== undefined ? SLOT_TO_CATEGORY[options.slot.toLowerCase()] : undefined;
  const queryObj: Record<string, unknown> = {
    status: { option: TRADE2_LOCKED_STATUS },
    stats: [],
  };
  if (options.name !== undefined && options.name.trim().length > 0) {
    queryObj.name = options.name.trim();
  }
  if (options.type !== undefined && options.type.trim().length > 0) {
    queryObj.type = options.type.trim();
  }
  if (category !== undefined) {
    queryObj.filters = {
      type_filters: {
        filters: { category: { option: category } },
      },
    };
  }
  return lockSecurableQuery({
    query: queryObj,
    sort: { price: "asc" },
  });
}

export function parseItemTextToSecurableQuery(rawText: string): Trade2QueryBody {
  const lines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  let rarity = "Rare";
  let headerLines: string[] = [];
  for (const ln of lines) {
    if (ln.startsWith("--------")) {
      break;
    }
    const rarMatch = /^(?:Rarity|稀有度|稀\s*有\s*度)\s*[:：]\s*(.+)$/i.exec(ln);
    if (rarMatch?.[1] !== undefined) {
      rarity = rarMatch[1].trim();
      continue;
    }
    if (/^(?:Item Class|物品类别|物品種類)\s*[:：]/i.test(ln)) {
      continue;
    }
    headerLines.push(ln);
  }
  headerLines = headerLines.slice(0, 2);
  const isUnique = /unique|传奇|傳奇/i.test(rarity);
  const name = isUnique && headerLines.length >= 2 ? headerLines[0] : undefined;
  const type = headerLines.length >= 2 ? headerLines[1] : headerLines[0];
  return buildBasicSecurableQuery({ name, type });
}

function buildItemPricerQuery(
  baseName: string,
  ilvl: number,
  fracturedOnly: boolean,
): Trade2QueryBody {
  return lockSecurableQuery({
    query: {
      status: { option: TRADE2_LOCKED_STATUS },
      type: baseName,
      filters: {
        misc_filters: {
          filters: {
            ilvl: { min: ilvl },
            ...(fracturedOnly ? { fractured_item: { option: "true" } } : {}),
          },
        },
      },
      stats: [],
    },
    sort: { price: "asc" },
  });
}

/**
 * Adapter wiring `@pob4agents/importers` `priceSingleItem` into `@pob4agents/analyzer`'s
 * `SecurableMarketPricer` for `#23` Buy-vs-Craft and `#18` `craft for-slot`.
 */
export function createCliSecurableMarketPricer(
  ctx: CliCommandContext,
  realm: Trade2Realm,
  league: string,
): SecurableMarketPricer {
  const session = createCliTrade2Session(ctx);

  const runQuote = async (
    baseName: string,
    ilvl: number,
    fracturedOnly: boolean,
  ): Promise<SecurablePriceQuote> => {
    const res = await priceSingleItem({
      realm,
      league,
      queryBody: buildItemPricerQuery(baseName, ilvl, fracturedOnly),
      currency: "exalted",
      offline: session.offline,
      client: session.client,
    });
    return {
      statusOption: TRADE2_LOCKED_STATUS,
      authTier: res.authTier ?? session.client.getAuthTier(realm),
      medianEx: res.medianPrice ?? null,
      lowEx: res.minPrice ?? null,
      sampleCount: res.sampleCount ?? 0,
      tradeUrl: res.tradeUrl,
      ...(res.degradedReason !== undefined ? { degradedReason: res.degradedReason } : {}),
    };
  };

  return {
    quoteFinishedItem: (req) => runQuote(req.baseName, req.ilvl, false),
    quoteFracturedBase: (req) => runQuote(req.baseName, req.ilvl, true),
    quoteNormalBase: (req) => runQuote(req.baseName, req.ilvl, false),
  };
}
