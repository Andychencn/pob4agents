// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { findUpDir, resolveRealExecPath } from "@pob4agents/lua-bridge";
import type { Trade2Realm } from "@pob4agents/schema";
import { resolveCacheDir } from "@pob4agents/updater";
import { createNetHttpClient, isOfflineEnv, type NetHttpClient } from "../http/net_http.js";
import { isRecord, readOptionalBoolean, readOptionalString } from "../shared/guards.js";
import { TRADE2_REALM_HOSTS } from "../trade/securable.js";

export const TRADE2_META_TTL_MS = 24 * 60 * 60 * 1000;
const PERMANENT_LEAGUES: ReadonlySet<string> = new Set(["standard", "hardcore"]);

export interface RawTrade2RealmDocs {
  readonly leagues: unknown;
  readonly items: unknown;
  readonly stats: unknown;
}

export interface LoadedTrade2MetaBundle {
  readonly realm: Trade2Realm;
  readonly targetDocs: RawTrade2RealmDocs;
  readonly intlDocs: RawTrade2RealmDocs;
  readonly league: string;
  readonly source: "fixture" | "cache" | "live" | "stale_cache";
  readonly statTextById: ReadonlyMap<string, string>;
  readonly intlStatTextById: ReadonlyMap<string, string>;
  readonly uniqueEnToLocal: Readonly<Record<string, string>>;
  readonly baseEnToLocal: Readonly<Record<string, string>>;
}

export interface LoadTrade2MetaOptions {
  readonly fixtureDir?: string | undefined;
  readonly cacheDir?: string | undefined;
  readonly offline?: boolean | undefined;
  readonly refresh?: boolean | undefined;
  readonly client?: NetHttpClient | undefined;
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly nowMs?: number | undefined;
}

export function resolveTrade2MetaFixtureDir(
  options: {
    readonly fixtureDir?: string | undefined;
    readonly execPath?: string | undefined;
    readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  } = {},
): string | null {
  if (options.fixtureDir !== undefined && options.fixtureDir.trim().length > 0) {
    const resolved = path.resolve(options.fixtureDir.trim());
    return fs.existsSync(resolved) ? resolved : null;
  }
  const env = options.env ?? process.env;
  const envDir = (env.POB2_META_FIXTURE_DIR ?? "").trim();
  if (envDir.length > 0) {
    const resolved = path.resolve(envDir);
    return fs.existsSync(resolved) ? resolved : null;
  }
  const execDir = path.dirname(resolveRealExecPath(options.execPath));
  const packagedCandidates = [
    path.join(execDir, "assets", "ssot", "trade2_meta"),
    path.resolve(execDir, "..", "assets", "ssot", "trade2_meta"),
  ];
  const envAssetsDir = (env.POB2_ASSETS_DIR ?? "").trim();
  if (envAssetsDir.length > 0) {
    packagedCandidates.push(path.join(path.resolve(envAssetsDir), "trade2_meta"));
  }
  for (const candidate of packagedCandidates) {
    if (fs.existsSync(path.join(candidate, "intl_stats.json"))) {
      return candidate;
    }
  }
  const repoRoot = findUpDir(
    path.join("tools", "data-pipeline", "fixtures", "trade2_meta", "intl_stats.json"),
    [process.cwd()],
  );
  if (repoRoot !== undefined) {
    return path.join(repoRoot, "tools", "data-pipeline", "fixtures", "trade2_meta");
  }
  return null;
}

export function pickCurrentSoftcoreLeague(leaguesDoc: unknown): string {
  if (!isRecord(leaguesDoc) || !Array.isArray(leaguesDoc.result)) {
    return "Standard";
  }
  const ids: string[] = [];
  for (const row of leaguesDoc.result) {
    if (!isRecord(row)) {
      continue;
    }
    const id = readOptionalString(row, "id")?.trim();
    const realm = readOptionalString(row, "realm");
    if (id !== undefined && id.length > 0 && (realm === undefined || realm === "poe2")) {
      ids.push(id);
    }
  }
  for (const name of ids) {
    const low = name.toLowerCase();
    if (!PERMANENT_LEAGUES.has(low) && !low.startsWith("hc ") && !low.includes("ssf")) {
      return name;
    }
  }
  return ids[0] ?? "Standard";
}

function indexStatsById(statsDoc: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!isRecord(statsDoc) || !Array.isArray(statsDoc.result)) {
    return out;
  }
  for (const grp of statsDoc.result) {
    if (!isRecord(grp) || !Array.isArray(grp.entries)) {
      continue;
    }
    for (const entry of grp.entries) {
      if (!isRecord(entry)) {
        continue;
      }
      const id = readOptionalString(entry, "id");
      const text = readOptionalString(entry, "text");
      if (id !== undefined && id.length > 0 && text !== undefined && !out.has(id)) {
        out.set(id, text);
      }
    }
  }
  return out;
}

function extractItemRows(itemsDoc: unknown): {
  readonly normals: readonly string[];
  readonly uniques: ReadonlyArray<readonly [string, string]>;
} {
  const normals: string[] = [];
  const uniques: Array<readonly [string, string]> = [];
  if (!isRecord(itemsDoc) || !Array.isArray(itemsDoc.result)) {
    return { normals, uniques };
  }
  for (const grp of itemsDoc.result) {
    if (!isRecord(grp) || !Array.isArray(grp.entries)) {
      continue;
    }
    for (const entry of grp.entries) {
      if (!isRecord(entry)) {
        continue;
      }
      const itemType = readOptionalString(entry, "type") ?? "";
      if (itemType.length === 0) {
        continue;
      }
      const isUnique = isRecord(entry.flags) && readOptionalBoolean(entry.flags, "unique") === true;
      if (isUnique) {
        const name = readOptionalString(entry, "name") ?? "";
        if (name.length > 0) {
          uniques.push([name, itemType]);
        }
      } else {
        normals.push(itemType);
      }
    }
  }
  return { normals, uniques };
}

function readFixtureRealmDocs(fixtureDir: string, realm: Trade2Realm): RawTrade2RealmDocs | null {
  const leaguesPath = path.join(fixtureDir, `${realm}_leagues.json`);
  const itemsPath = path.join(fixtureDir, `${realm}_items.json`);
  const statsPath = path.join(fixtureDir, `${realm}_stats.json`);
  if (!fs.existsSync(leaguesPath) || !fs.existsSync(itemsPath) || !fs.existsSync(statsPath)) {
    return null;
  }
  return {
    leagues: JSON.parse(fs.readFileSync(leaguesPath, "utf8")),
    items: JSON.parse(fs.readFileSync(itemsPath, "utf8")),
    stats: JSON.parse(fs.readFileSync(statsPath, "utf8")),
  };
}

async function fetchOrLoadRealmDocs(
  realm: Trade2Realm,
  options: LoadTrade2MetaOptions,
): Promise<{
  readonly docs: RawTrade2RealmDocs;
  readonly source: "fixture" | "cache" | "live" | "stale_cache";
}> {
  const env = options.env ?? process.env;
  const offline = options.offline ?? isOfflineEnv(env);
  const explicitFixture =
    options.fixtureDir !== undefined || (env.POB2_META_FIXTURE_DIR ?? "").trim().length > 0;
  const fixtureDir = resolveTrade2MetaFixtureDir({ fixtureDir: options.fixtureDir, env });

  if ((explicitFixture || offline) && fixtureDir !== null) {
    const docs = readFixtureRealmDocs(fixtureDir, realm);
    if (docs !== null) {
      return { docs, source: "fixture" };
    }
  }

  const client =
    options.client ??
    createNetHttpClient({
      offline,
      cacheDir: options.cacheDir ?? resolveCacheDir(undefined, env),
      env,
    });
  const base = TRADE2_REALM_HOSTS[realm];

  try {
    const [leaguesRes, itemsRes, statsRes] = await Promise.all([
      client.getCachedJson({
        url: `${base}/api/trade2/data/leagues`,
        cacheKey: `trade2_meta_${realm}_leagues`,
        ttlMs: TRADE2_META_TTL_MS,
        forceRefresh: options.refresh,
        nowMs: options.nowMs,
      }),
      client.getCachedJson({
        url: `${base}/api/trade2/data/items`,
        cacheKey: `trade2_meta_${realm}_items`,
        ttlMs: TRADE2_META_TTL_MS,
        forceRefresh: options.refresh,
        nowMs: options.nowMs,
      }),
      client.getCachedJson({
        url: `${base}/api/trade2/data/stats`,
        cacheKey: `trade2_meta_${realm}_stats`,
        ttlMs: TRADE2_META_TTL_MS,
        forceRefresh: options.refresh,
        nowMs: options.nowMs,
      }),
    ]);

    const anyStale = leaguesRes.stale || itemsRes.stale || statsRes.stale;
    const allCache = leaguesRes.fromCache && itemsRes.fromCache && statsRes.fromCache;
    return {
      docs: {
        leagues: leaguesRes.data,
        items: itemsRes.data,
        stats: statsRes.data,
      },
      source: anyStale ? "stale_cache" : allCache ? "cache" : "live",
    };
  } catch (err) {
    // Graceful fallback to repo bundled fixtures if available
    if (fixtureDir !== null) {
      const docs = readFixtureRealmDocs(fixtureDir, realm);
      if (docs !== null) {
        return { docs, source: "fixture" };
      }
    }
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(
      "POE2-IMPORT-ERROR",
      "ImportError",
      `Failed to load Trade2 metadata for realm '${realm}': ${err instanceof Error ? err.message : String(err)}`,
      { exitCode: EXIT_CODES.INVALID_ARGS, cause: err },
    );
  }
}

/**
 * 3-realm Trade2 metadata store (`POB2_META_FIXTURE_DIR` + 24h TTL atomic cache + English fallback).
 * Returns `RawTrade2RealmDocs` directly consumable by `@pob4agents/solvers`'s `resolveRealmMetaBundle`.
 */
export async function loadTrade2MetaBundle(
  realm: Trade2Realm,
  options: LoadTrade2MetaOptions = {},
): Promise<LoadedTrade2MetaBundle> {
  const intlLoaded = await fetchOrLoadRealmDocs("intl", options);
  const targetLoaded = realm === "intl" ? intlLoaded : await fetchOrLoadRealmDocs(realm, options);

  const intlStatTextById = indexStatsById(intlLoaded.docs.stats);
  const statTextById =
    realm === "intl" ? intlStatTextById : indexStatsById(targetLoaded.docs.stats);

  const intlItems = extractItemRows(intlLoaded.docs.items);
  const locItems = realm === "intl" ? intlItems : extractItemRows(targetLoaded.docs.items);

  const baseEnToLocal: Record<string, string> = {};
  if (intlItems.normals.length === locItems.normals.length) {
    for (let i = 0; i < intlItems.normals.length; i += 1) {
      const en = intlItems.normals[i];
      const loc = locItems.normals[i];
      if (en !== undefined && loc !== undefined) {
        baseEnToLocal[en] = loc;
      }
    }
  }
  const uniqueEnToLocal: Record<string, string> = {};
  if (intlItems.uniques.length === locItems.uniques.length) {
    for (let i = 0; i < intlItems.uniques.length; i += 1) {
      const en = intlItems.uniques[i];
      const loc = locItems.uniques[i];
      if (en !== undefined && loc !== undefined) {
        uniqueEnToLocal[en[0]] = loc[0];
      }
    }
  }

  return {
    realm,
    targetDocs: targetLoaded.docs,
    intlDocs: intlLoaded.docs,
    league: pickCurrentSoftcoreLeague(targetLoaded.docs.leagues),
    source: targetLoaded.source,
    statTextById,
    intlStatTextById,
    uniqueEnToLocal,
    baseEnToLocal,
  };
}
