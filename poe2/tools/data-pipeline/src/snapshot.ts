// SPDX-License-Identifier: GPL-3.0-only
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  asOptionalString,
  isRecord,
  REALM_BASE_URLS,
  TRADE2_ENDPOINTS,
  TRADE2_REALMS,
  type Trade2Endpoint,
  type Trade2ItemEntry,
  type Trade2ItemGroup,
  type Trade2ItemsDoc,
  type Trade2LeagueEntry,
  type Trade2LeaguesDoc,
  type Trade2Realm,
  type Trade2StatEntry,
  type Trade2StatGroup,
  type Trade2StatsDoc,
} from "./types.js";

export const USER_AGENT = "pob4agents-data-pipeline/0.1";

export const TABLET_IMPLICIT_IDS: ReadonlySet<string> = new Set([
  "implicit.stat_4041853756", // Irradiated
  "implicit.stat_2219129443", // Breach
  "implicit.stat_3166002380", // Ritual
  "implicit.stat_3879011313", // Delirium
  "implicit.stat_1714888636", // Expedition
  "implicit.stat_2369421690", // Abyss
  "implicit.stat_3376302538", // Overseer
  "implicit.stat_3035440454", // Temple
]);

export const PSEUDO_KEEP_IDS: ReadonlySet<string> = new Set([
  "pseudo.pseudo_number_of_uses_remaining",
]);

export const RELEVANT_STAT_RE = new RegExp(
  [
    "\\bmap\\b",
    "tablet",
    "breach",
    "ritual",
    "abyss",
    "delirium",
    "delirious",
    "expedition",
    "overseer",
    "boss",
    "temple",
    "vaal",
    "experience",
    "pack size",
    "effectiveness",
    "random modifier",
    "uses remaining",
    "waystone",
    "monster",
    "resistance",
    "curse",
    "regenerat",
    "recovery",
    "reflect",
    "critical",
    "tribute",
    "favour",
    "omen",
    "wombgift",
    "hiveblood",
    "vruun",
    "runic",
    "verisium",
    "remnant",
    "logbook",
    "simulacrum",
    "splinter",
    "azmeri",
    "shrine",
    "strongbox",
    "essence",
    "rogue exile",
    "summoning circle",
    "unique monsters",
    "rare chest",
    "gold",
    "rarity of items",
    "quantity of items",
    "temporal chains",
    "elemental weakness",
    "enfeeble",
    "vulnerability",
    "burning ground",
    "ignited ground",
    "shocked ground",
    "chilled ground",
    "mana siphoning",
    "ailment threshold",
    "armour",
    "evasion",
    "penetrat",
    "extra chaos",
    "as extra",
    "irradiat",
    "beacon",
    "desecrat",
    "additional crystal",
  ].join("|"),
  "i",
);

export const DRIFT_REMOVE_STAT_RE = new RegExp(
  ["\\bbreach", "wombgift", "hiveblood", "vruun", "increased effectiveness"].join("|"),
  "i",
);

export const DRIFT_REMOVE_BASES: ReadonlySet<string> = new Set([
  "Breach Tablet",
  "裂痕碑牌",
  "裂隙石板",
]);

export const ITEM_KEEP_RE = /tablet|waystone|碑牌|石板|引路石|換界石|换界石/i;

export interface FetchJsonResult {
  readonly ok: boolean;
  readonly status: number;
  readonly bytes: number;
  readonly data: unknown;
  readonly error: string | null;
}

export interface RealmFetchSummary {
  readonly status: "LIVE_OK" | "MISSING_LIVE_DATA";
  readonly leagues?: number;
  readonly items?: number;
  readonly driftedItems?: number;
  readonly stats?: number;
  readonly driftedStats?: number;
}

export interface SnapshotRunSummary {
  readonly selectedStatIds: number;
  readonly driftRemovedStatIds: number;
  readonly realms: Readonly<Record<Trade2Realm, RealmFetchSummary>>;
}

function getRawResultArray(raw: unknown): unknown[] {
  if (!isRecord(raw) || !Array.isArray(raw.result)) {
    return [];
  }
  return raw.result;
}

export async function fetchJson(url: string, timeoutMs = 20_000): Promise<FetchJsonResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    const text = await res.text();
    let data: unknown = null;
    if (res.ok) {
      data = JSON.parse(text);
    }
    return { ok: res.ok, status: res.status, bytes: text.length, data, error: null };
  } catch (err) {
    return { ok: false, status: 0, bytes: 0, data: null, error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export function trimLeagues(raw: unknown): Trade2LeaguesDoc {
  const entries: Trade2LeagueEntry[] = [];
  for (const item of getRawResultArray(raw)) {
    if (!isRecord(item) || typeof item.id !== "string") {
      continue;
    }
    const realm = asOptionalString(item.realm);
    const text = asOptionalString(item.text);
    const entry: Trade2LeagueEntry = {
      id: item.id,
      ...(realm !== undefined ? { realm } : {}),
      ...(text !== undefined ? { text } : {}),
    };
    entries.push(entry);
  }
  const poe2 = entries.filter((e) => e.realm === undefined || e.realm === "poe2");
  return { result: poe2.length > 0 ? poe2 : entries.slice(0, 10) };
}

export function trimItems(raw: unknown): Trade2ItemsDoc {
  const outGroups: Trade2ItemGroup[] = [];
  for (const group of getRawResultArray(raw)) {
    if (!isRecord(group) || typeof group.id !== "string" || typeof group.label !== "string") {
      continue;
    }
    const rawEntries = Array.isArray(group.entries) ? group.entries : [];
    const matched: Trade2ItemEntry[] = [];
    for (const entry of rawEntries) {
      if (!isRecord(entry) || typeof entry.type !== "string") {
        continue;
      }
      const text = asOptionalString(entry.text);
      const name = asOptionalString(entry.name);
      const hay = `${entry.type} ${text ?? ""} ${name ?? ""}`;
      if (!ITEM_KEEP_RE.test(hay)) {
        continue;
      }
      const rawFlags = isRecord(entry.flags) ? entry.flags : null;
      const isUnique = rawFlags !== null && rawFlags.unique === true;
      matched.push({
        type: entry.type,
        ...(text !== undefined ? { text } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(isUnique ? { flags: { unique: true } } : {}),
      });
    }
    if (matched.length > 0) {
      outGroups.push({ id: group.id, label: group.label, entries: matched });
    }
  }
  return { result: outGroups };
}

export function selectStatIdsFromIntl(intlStatsRaw: unknown): {
  keepIds: Set<string>;
  driftRemoveIds: Set<string>;
} {
  const keepIds = new Set<string>([...TABLET_IMPLICIT_IDS, ...PSEUDO_KEEP_IDS]);
  const driftRemoveIds = new Set<string>(["implicit.stat_2219129443"]);
  const decoyCandidates: string[] = [];

  for (const group of getRawResultArray(intlStatsRaw)) {
    if (!isRecord(group) || typeof group.id !== "string" || !Array.isArray(group.entries)) {
      continue;
    }
    for (const entry of group.entries) {
      if (!isRecord(entry)) {
        continue;
      }
      const id = typeof entry.id === "string" ? entry.id : "";
      const text = typeof entry.text === "string" ? entry.text : "";
      if (id.length === 0 || keepIds.has(id)) {
        continue;
      }
      if (group.id === "implicit" && /tablet|uses remaining|map|waystone/i.test(text)) {
        keepIds.add(id);
        continue;
      }
      if (group.id === "explicit") {
        if (RELEVANT_STAT_RE.test(text)) {
          keepIds.add(id);
          if (DRIFT_REMOVE_STAT_RE.test(text)) {
            driftRemoveIds.add(id);
          }
        } else {
          decoyCandidates.push(id);
        }
      }
    }
  }

  const targetDecoys = 150;
  if (decoyCandidates.length > 0) {
    const step = Math.max(1, Math.floor(decoyCandidates.length / targetDecoys));
    let added = 0;
    for (let i = 0; i < decoyCandidates.length && added < targetDecoys; i += step) {
      const candidate = decoyCandidates[i];
      if (candidate !== undefined) {
        keepIds.add(candidate);
        added += 1;
      }
    }
  }

  return { keepIds, driftRemoveIds };
}

export function trimStats(
  raw: unknown,
  keepIds: ReadonlySet<string>,
  excludeIds: ReadonlySet<string> | null = null,
): Trade2StatsDoc {
  const outGroups: Trade2StatGroup[] = [];
  for (const group of getRawResultArray(raw)) {
    if (!isRecord(group) || typeof group.id !== "string" || typeof group.label !== "string") {
      continue;
    }
    if (group.id !== "pseudo" && group.id !== "implicit" && group.id !== "explicit") {
      continue;
    }
    const rawEntries = Array.isArray(group.entries) ? group.entries : [];
    const kept: Trade2StatEntry[] = [];
    for (const entry of rawEntries) {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        typeof entry.text !== "string" ||
        typeof entry.type !== "string"
      ) {
        continue;
      }
      if (!keepIds.has(entry.id)) {
        continue;
      }
      if (excludeIds?.has(entry.id)) {
        continue;
      }
      kept.push({ id: entry.id, text: entry.text, type: entry.type });
    }
    outGroups.push({ id: group.id, label: group.label, entries: kept });
  }
  return { result: outGroups };
}

export function makeDriftedItems(trimmedItems: Trade2ItemsDoc): Trade2ItemsDoc {
  return {
    result: trimmedItems.result.map((group) => ({
      id: group.id,
      label: group.label,
      entries: group.entries.filter((entry) => !DRIFT_REMOVE_BASES.has(entry.type)),
    })),
  };
}

export function countGroupedEntries(
  doc: Trade2ItemsDoc | Trade2StatsDoc | Trade2LeaguesDoc,
): number {
  let total = 0;
  for (const item of doc.result) {
    if ("entries" in item && Array.isArray(item.entries)) {
      total += item.entries.length;
    } else {
      total += 1;
    }
  }
  return total;
}

function writeJsonFile(filePath: string, payload: unknown): void {
  writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

export async function fetchTrade2Snapshot(
  metaDir: string,
  driftDir: string,
  fetcher: (url: string) => Promise<FetchJsonResult> = fetchJson,
): Promise<SnapshotRunSummary> {
  mkdirSync(metaDir, { recursive: true });
  mkdirSync(driftDir, { recursive: true });

  const fetched: Record<Trade2Realm, Record<Trade2Endpoint, unknown>> = {
    intl: { leagues: null, items: null, stats: null },
    tw: { leagues: null, items: null, stats: null },
    cn: { leagues: null, items: null, stats: null },
  };

  for (const realm of TRADE2_REALMS) {
    const baseUrl = REALM_BASE_URLS[realm];
    for (const endpoint of TRADE2_ENDPOINTS) {
      const res = await fetcher(`${baseUrl}/api/trade2/data/${endpoint}`);
      fetched[realm][endpoint] = res.ok ? res.data : null;
    }
  }

  if (fetched.intl.leagues === null || fetched.intl.items === null || fetched.intl.stats === null) {
    throw new Error("FATAL: intl endpoints failed to load.");
  }

  const { keepIds, driftRemoveIds } = selectStatIdsFromIntl(fetched.intl.stats);
  const realmSummaries: Record<Trade2Realm, RealmFetchSummary> = {
    intl: { status: "MISSING_LIVE_DATA" },
    tw: { status: "MISSING_LIVE_DATA" },
    cn: { status: "MISSING_LIVE_DATA" },
  };

  for (const realm of TRADE2_REALMS) {
    const rawLeagues = fetched[realm].leagues;
    const rawItems = fetched[realm].items;
    const rawStats = fetched[realm].stats;
    if (rawLeagues === null || rawItems === null || rawStats === null) {
      continue;
    }

    const leagues = trimLeagues(rawLeagues);
    const items = trimItems(rawItems);
    const stats = trimStats(rawStats, keepIds);
    const driftedItems = makeDriftedItems(items);
    const driftedStats = trimStats(rawStats, keepIds, driftRemoveIds);

    writeJsonFile(resolve(metaDir, `${realm}_leagues.json`), leagues);
    writeJsonFile(resolve(metaDir, `${realm}_items.json`), items);
    writeJsonFile(resolve(metaDir, `${realm}_stats.json`), stats);

    writeJsonFile(resolve(driftDir, `${realm}_leagues.json`), leagues);
    writeJsonFile(resolve(driftDir, `${realm}_items.json`), driftedItems);
    writeJsonFile(resolve(driftDir, `${realm}_stats.json`), driftedStats);

    realmSummaries[realm] = {
      status: "LIVE_OK",
      leagues: leagues.result.length,
      items: countGroupedEntries(items),
      driftedItems: countGroupedEntries(driftedItems),
      stats: countGroupedEntries(stats),
      driftedStats: countGroupedEntries(driftedStats),
    };
  }

  return {
    selectedStatIds: keepIds.size,
    driftRemovedStatIds: driftRemoveIds.size,
    realms: realmSummaries,
  };
}
