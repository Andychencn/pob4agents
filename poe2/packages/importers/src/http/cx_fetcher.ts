// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { resolveCacheDir } from "@pob4agents/updater";
import {
  buildCxPriceBook,
  type CxPriceBook,
  parsePoe2ScoutPayload,
  type SecondaryPriceFeed,
} from "./cx_valuation.js";
import { createNetHttpClient, type NetHttpClient, writeFileAtomic } from "./net_http.js";

export const GGG_CX_API_BASE = "https://web.poecdn.com/api/currency-exchange/poe2" as const;
export const POE2SCOUT_CURRENCY_URL = "https://poe2scout.com/api/items/currency/currency" as const;

const CX_CACHE_RETENTION_HOURS = 24;

/**
 * Return the latest sealed UTC hour timestamp (`cur_hour - 3600`).
 * NEVER returns `cur_hour` (404) and NEVER requests bare path without `{hour_ts}` (genesis cursor trap).
 */
export function computeClosedHourTs(nowMs = Date.now()): number {
  const curHour = Math.floor(nowMs / 1000 / 3600) * 3600;
  return curHour - 3600;
}

export function buildGggCxHourUrl(hourTs: number, baseUrl: string = GGG_CX_API_BASE): string {
  const aligned = Math.floor(hourTs / 3600) * 3600;
  return `${baseUrl.replace(/\/+$/, "")}/${aligned}`;
}

export interface FetchCxPriceBookOptions {
  readonly league?: string | undefined;
  readonly client?: NetHttpClient | undefined;
  readonly cacheDir?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly poe2ScoutUrl?: string | undefined;
  readonly includePoe2ScoutFallback?: boolean | undefined;
  readonly windowHours?: number | undefined;
  readonly nowMs?: number | undefined;
  readonly extraMetaMap?: Readonly<Record<string, string>> | undefined;
}

function readHourlyCache(cacheDir: string, hourTs: number): unknown | null {
  const filePath = path.join(cacheDir, "cx", `cx_poe2_${hourTs}.json.gz`);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    return JSON.parse(zlib.gunzipSync(fs.readFileSync(filePath)).toString("utf8"));
  } catch {
    return null;
  }
}

function writeHourlyCache(cacheDir: string, hourTs: number, payload: unknown): void {
  const cxDir = path.join(cacheDir, "cx");
  const filePath = path.join(cxDir, `cx_poe2_${hourTs}.json.gz`);
  try {
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), "utf8"));
    writeFileAtomic(filePath, gz);
  } catch {
    // Best-effort cache write.
  }
}

function pruneOldHourlyCaches(cacheDir: string, latestHourTs: number): void {
  const cxDir = path.join(cacheDir, "cx");
  if (!fs.existsSync(cxDir)) {
    return;
  }
  const cutoff = latestHourTs - CX_CACHE_RETENTION_HOURS * 3600;
  try {
    for (const name of fs.readdirSync(cxDir)) {
      const m = /^cx_poe2_(\d+)\.json\.gz$/.exec(name);
      if (m?.[1] !== undefined && Number.parseInt(m[1], 10) < cutoff) {
        try {
          fs.unlinkSync(path.join(cxDir, name));
        } catch {
          // Ignore individual unlink failures.
        }
      }
    }
  } catch {
    // Ignore prune failures.
  }
}

function findLatestCachedSnapshots(
  cacheDir: string,
  maxCount: number,
): { readonly hours: number[]; readonly snapshots: unknown[] } {
  const cxDir = path.join(cacheDir, "cx");
  if (!fs.existsSync(cxDir)) {
    return { hours: [], snapshots: [] };
  }
  const found: number[] = [];
  try {
    for (const name of fs.readdirSync(cxDir)) {
      const m = /^cx_poe2_(\d+)\.json\.gz$/.exec(name);
      if (m?.[1] !== undefined) {
        found.push(Number.parseInt(m[1], 10));
      }
    }
  } catch {
    return { hours: [], snapshots: [] };
  }
  found.sort((a, b) => b - a);
  const hours: number[] = [];
  const snapshots: unknown[] = [];
  for (const h of found.slice(0, maxCount)) {
    const data = readHourlyCache(cacheDir, h);
    if (data !== null) {
      hours.push(h);
      snapshots.push(data);
    }
  }
  return { hours, snapshots };
}

/**
 * Fetch GGG Official Zero-Auth CDN Currency Exchange (`GET .../poe2/{hour_ts}`) with:
 * - Sealed-hour alignment & up to 3h 404 rollback (never hits bare genesis URL or open cur_hour),
 * - Multi-hour (default 3h) volume aggregation,
 * - Immutable hourly `.json.gz` atomic disk cache + `[cx-stale]` offline/error fallback,
 * - Optional `poe2scout` secondary fallback for missing/low-volume assets.
 */
export async function fetchOfficialCxPriceBook(
  options: FetchCxPriceBookOptions = {},
): Promise<CxPriceBook> {
  const nowMs = options.nowMs ?? Date.now();
  const client = options.client ?? createNetHttpClient({ cacheDir: options.cacheDir });
  const cacheDir = options.cacheDir ?? client.cacheDir ?? resolveCacheDir();
  const baseUrl = options.baseUrl ?? GGG_CX_API_BASE;
  const windowHours = Math.max(1, Math.min(6, options.windowHours ?? 3));
  const warnings: string[] = [];

  const firstClosed = computeClosedHourTs(nowMs);
  const snapshots: unknown[] = [];
  const hoursAggregated: number[] = [];
  let stale = false;

  // Probe up to 3 lookback hours to find the first sealed hour (handles 0-180s top-of-hour lag).
  let anchorHour: number | null = null;
  for (let shift = 0; shift < 3; shift += 1) {
    const cand = firstClosed - shift * 3600;
    const cached = readHourlyCache(cacheDir, cand);
    if (cached !== null) {
      anchorHour = cand;
      snapshots.push(cached);
      hoursAggregated.push(cand);
      break;
    }
    if (client.offline) {
      continue;
    }
    try {
      const resp = await client.request({ method: "GET", url: buildGggCxHourUrl(cand, baseUrl) });
      if (resp.status === 200) {
        const parsed: unknown = JSON.parse(resp.body.toString("utf8"));
        writeHourlyCache(cacheDir, cand, parsed);
        anchorHour = cand;
        snapshots.push(parsed);
        hoursAggregated.push(cand);
        break;
      }
      if (resp.status === 404) {
        continue;
      }
      warnings.push(`GGG CDN CX returned HTTP ${resp.status} for hour ${cand}.`);
      break;
    } catch (err) {
      warnings.push(
        `GGG CDN CX fetch error: ${client.redact(err instanceof Error ? err.message : String(err))}`,
      );
      break;
    }
  }

  // Fetch remaining hours in the rolling window.
  if (anchorHour !== null) {
    for (let i = 1; i < windowHours; i += 1) {
      const h = anchorHour - i * 3600;
      const cached = readHourlyCache(cacheDir, h);
      if (cached !== null) {
        snapshots.push(cached);
        hoursAggregated.push(h);
        continue;
      }
      if (client.offline) {
        continue;
      }
      try {
        const resp = await client.request({ method: "GET", url: buildGggCxHourUrl(h, baseUrl) });
        if (resp.status === 200) {
          const parsed: unknown = JSON.parse(resp.body.toString("utf8"));
          writeHourlyCache(cacheDir, h, parsed);
          snapshots.push(parsed);
          hoursAggregated.push(h);
        }
      } catch {
        // Keep partial rolling window rather than failing.
      }
    }
    pruneOldHourlyCaches(cacheDir, anchorHour);
  } else {
    const staleLocal = findLatestCachedSnapshots(cacheDir, windowHours);
    if (staleLocal.snapshots.length > 0) {
      snapshots.push(...staleLocal.snapshots);
      hoursAggregated.push(...staleLocal.hours);
      stale = true;
      warnings.push("[cx-stale] Using cached historical GGG CDN CX snapshot.");
    }
  }

  const secondaryFeeds: SecondaryPriceFeed[] = [];
  if (options.includePoe2ScoutFallback === true && !client.offline) {
    const scoutUrl = options.poe2ScoutUrl ?? POE2SCOUT_CURRENCY_URL;
    const leagueParam = options.league ? `?league=${encodeURIComponent(options.league)}` : "";
    try {
      const resp = await client.request({ method: "GET", url: `${scoutUrl}${leagueParam}` });
      if (resp.status === 200) {
        const parsed: unknown = JSON.parse(resp.body.toString("utf8"));
        secondaryFeeds.push(parsePoe2ScoutPayload(parsed));
      }
    } catch {
      warnings.push("poe2scout secondary fallback unavailable; using GGG CDN CX + baseline.");
    }
  }

  return buildCxPriceBook(snapshots, {
    league: options.league,
    hoursAggregated,
    secondaryFeeds,
    stale,
    extraMetaMap: options.extraMetaMap,
    extraWarnings: warnings,
  });
}
