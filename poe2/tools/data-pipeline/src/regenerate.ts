#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { loadSnapshotBundles } from "./fingerprint.js";
import { buildCrossRealmStatMap, formatMissingTranslationReportMd } from "./localization.js";
import {
  parseBasesLua,
  parseEssencesLua,
  parseGemsLua,
  parseModRunesLua,
  parseQuestRewardsLua,
  parseSpectresLua,
  parseUniquesLua,
} from "./lua_parsers.js";
import {
  buildSchemaFingerprintsFile,
  type FingerprintCheckResult,
  readSchemaFingerprintsFile,
  type TableDatasetInput,
  verifySchemaFingerprints,
  writeSchemaFingerprintsFile,
} from "./schema_fingerprints.js";
import type {
  CrossRealmStatMap,
  Pob2BaseItem,
  Pob2Essence,
  Pob2Gem,
  Pob2QuestReward,
  Pob2Rune,
  Pob2Spectre,
  Pob2UniqueItem,
  SchemaFingerprintsFile,
  TriRealmTabletRelicDict,
} from "./schemas.js";
import { buildTriRealmTabletRelicDict } from "./tablet_relic_dict.js";

export interface ExtractedPob2LuaData {
  readonly bases: readonly Pob2BaseItem[];
  readonly uniques: readonly Pob2UniqueItem[];
  readonly gems: readonly Pob2Gem[];
  readonly essences: readonly Pob2Essence[];
  readonly skippedDormantCurrencies: readonly string[];
  readonly runes: readonly Pob2Rune[];
  readonly questRewards: readonly Pob2QuestReward[];
  readonly spectres: readonly Pob2Spectre[];
}

function readLuaDirFiles(dirPath: string): Array<{ fileName: string; content: string }> {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const entries = fs
    .readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".lua"))
    .sort((a, b) => a.name.localeCompare(b.name));
  return entries.map((entry) => ({
    fileName: entry.name,
    content: fs.readFileSync(path.join(dirPath, entry.name), "utf8"),
  }));
}

export function extractPob2LuaDataDir(luaDataDir: string): ExtractedPob2LuaData {
  const bases: Pob2BaseItem[] = [];
  for (const file of readLuaDirFiles(path.join(luaDataDir, "Bases"))) {
    bases.push(...parseBasesLua(file.content));
  }

  const uniques: Pob2UniqueItem[] = [];
  for (const file of readLuaDirFiles(path.join(luaDataDir, "Uniques"))) {
    const classHint = path.basename(file.fileName, path.extname(file.fileName));
    uniques.push(...parseUniquesLua(file.content, classHint));
  }

  const gemsPath = path.join(luaDataDir, "Gems.lua");
  const gems = fs.existsSync(gemsPath) ? parseGemsLua(fs.readFileSync(gemsPath, "utf8")) : [];

  const essencesPath = path.join(luaDataDir, "Essences.lua");
  const essenceRes = fs.existsSync(essencesPath)
    ? parseEssencesLua(fs.readFileSync(essencesPath, "utf8"))
    : { essences: [], skippedDormant: [] };

  const runesPath = path.join(luaDataDir, "ModRunes.lua");
  const runes = fs.existsSync(runesPath)
    ? parseModRunesLua(fs.readFileSync(runesPath, "utf8"))
    : [];

  const questsPath = path.join(luaDataDir, "QuestRewards.lua");
  const questRewards = fs.existsSync(questsPath)
    ? parseQuestRewardsLua(fs.readFileSync(questsPath, "utf8"))
    : [];

  const spectresPath = path.join(luaDataDir, "Spectres.lua");
  const spectres = fs.existsSync(spectresPath)
    ? parseSpectresLua(fs.readFileSync(spectresPath, "utf8"))
    : [];

  return {
    bases,
    uniques,
    gems,
    essences: essenceRes.essences,
    skippedDormantCurrencies: essenceRes.skippedDormant,
    runes,
    questRewards,
    spectres,
  };
}

function toRecordRows<T extends object>(rows: readonly T[]): Record<string, unknown>[] {
  return rows.map((row) => {
    const record: Record<string, unknown> = {};
    for (const key of Object.keys(row)) {
      record[key] = Reflect.get(row, key);
    }
    return record;
  });
}

export function buildPipelineDatasets(
  statMap: CrossRealmStatMap,
  tabletRelicDict: TriRealmTabletRelicDict,
  luaData?: ExtractedPob2LuaData,
): TableDatasetInput[] {
  const datasets: TableDatasetInput[] = [
    {
      tableName: "tablet_bases",
      keyField: "canonicalEn",
      rows: toRecordRows(tabletRelicDict.tabletBases),
      minExpectedRows: 8,
    },
    {
      tableName: "tablet_uniques",
      keyField: "canonicalEn",
      rows: toRecordRows(tabletRelicDict.tabletUniques),
      minExpectedRows: 10,
    },
    {
      tableName: "relic_bases",
      keyField: "canonicalEn",
      rows: toRecordRows(tabletRelicDict.relicBases),
      minExpectedRows: 7,
    },
    {
      tableName: "cross_realm_stats",
      keyField: "statId",
      rows: toRecordRows(statMap.entries),
      minExpectedRows: Math.max(1, Math.floor(statMap.entries.length * 0.7)),
    },
  ];

  if (luaData !== undefined) {
    if (luaData.bases.length > 0) {
      datasets.push({
        tableName: "pob2_bases",
        keyField: "name",
        rows: toRecordRows(luaData.bases),
      });
    }
    if (luaData.uniques.length > 0) {
      datasets.push({
        tableName: "pob2_uniques",
        keyField: "name",
        rows: toRecordRows(luaData.uniques),
      });
    }
    if (luaData.gems.length > 0) {
      datasets.push({
        tableName: "pob2_gems",
        keyField: "id",
        rows: toRecordRows(luaData.gems),
      });
    }
    if (luaData.essences.length > 0) {
      datasets.push({
        tableName: "pob2_essences",
        keyField: "id",
        rows: toRecordRows(luaData.essences),
      });
    }
    if (luaData.runes.length > 0) {
      datasets.push({
        tableName: "pob2_runes",
        keyField: "id",
        rows: toRecordRows(luaData.runes),
      });
    }
    if (luaData.questRewards.length > 0) {
      datasets.push({
        tableName: "pob2_quest_rewards",
        keyField: "id",
        rows: toRecordRows(luaData.questRewards),
      });
    }
    if (luaData.spectres.length > 0) {
      datasets.push({
        tableName: "pob2_spectres",
        keyField: "id",
        rows: toRecordRows(luaData.spectres),
      });
    }
  }

  return datasets;
}

export interface RegenerateOptions {
  readonly metaDir: string;
  readonly luaDataDir?: string;
  readonly baselineFingerprintsPath?: string;
  readonly outDir?: string;
  readonly poe2Patch?: string;
  readonly generatedAt?: string;
  readonly writeGz?: boolean;
}

export interface RegenerateResult {
  readonly ok: boolean;
  readonly fingerprints: SchemaFingerprintsFile;
  readonly fingerprintCheck: FingerprintCheckResult | null;
  readonly statMap: CrossRealmStatMap;
  readonly tabletRelicDict: TriRealmTabletRelicDict;
  readonly luaData: ExtractedPob2LuaData | null;
}

export function runRegeneratePipeline(options: RegenerateOptions): RegenerateResult {
  const poe2Patch = options.poe2Patch ?? "0.5.5";
  const bundles = loadSnapshotBundles(path.resolve(options.metaDir));
  const statMap = buildCrossRealmStatMap(bundles, poe2Patch);
  const tabletRelicDict = buildTriRealmTabletRelicDict();
  const luaData =
    options.luaDataDir !== undefined
      ? extractPob2LuaDataDir(path.resolve(options.luaDataDir))
      : null;

  const datasets = buildPipelineDatasets(statMap, tabletRelicDict, luaData ?? undefined);
  const fingerprints = buildSchemaFingerprintsFile(datasets, poe2Patch, options.generatedAt);

  let fingerprintCheck: FingerprintCheckResult | null = null;
  if (options.baselineFingerprintsPath !== undefined) {
    const baseline = readSchemaFingerprintsFile(path.resolve(options.baselineFingerprintsPath));
    fingerprintCheck = verifySchemaFingerprints(baseline, fingerprints);
  }

  if (options.outDir !== undefined) {
    const absOut = path.resolve(options.outDir);
    fs.mkdirSync(absOut, { recursive: true });
    writeSchemaFingerprintsFile(path.join(absOut, "schema_fingerprints.json"), fingerprints);
    fs.writeFileSync(
      path.join(absOut, "tablet_relic_dict.json"),
      `${JSON.stringify(tabletRelicDict, null, 2)}\n`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(absOut, "cross_realm_stats.json"),
      `${JSON.stringify(statMap, null, 2)}\n`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(absOut, "missing_translations.md"),
      formatMissingTranslationReportMd(statMap),
      "utf8",
    );
    if (options.writeGz === true) {
      const bundlePayload = JSON.stringify({
        poe2Patch,
        tabletRelicDict,
        crossRealmStats: statMap,
        ...(luaData !== null ? { luaData } : {}),
      });
      fs.writeFileSync(
        path.join(absOut, "poe2_pipeline_bundle.json.gz"),
        gzipSync(Buffer.from(bundlePayload, "utf8")),
      );
    }
  }

  const ok = fingerprintCheck === null ? true : fingerprintCheck.ok;
  return { ok, fingerprints, fingerprintCheck, statMap, tabletRelicDict, luaData };
}

function defaultFixturesRoot(): string {
  let cursor = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i += 1) {
    const candidate = path.join(cursor, "fixtures");
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      break;
    }
    cursor = parent;
  }
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../fixtures");
}

export function runRegenerateCli(argv: readonly string[]): number {
  const fixturesRoot = defaultFixturesRoot();
  let metaDir = path.join(fixturesRoot, "trade2_meta");
  let luaDataDir: string | undefined;
  let baselineFingerprintsPath: string | undefined;
  let outDir: string | undefined;
  let poe2Patch = "0.5.5";
  let writeGz = false;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: regenerate [--meta-dir <dir>] [--lua-dir <dir>] [--baseline-fp <file>] [--out <dir>] [--patch <ver>] [--write-gz] [--json]",
      );
      return 0;
    }
    if (arg === "--json") {
      json = true;
    } else if (arg === "--write-gz") {
      writeGz = true;
    } else if (arg === "--meta-dir" && argv[i + 1] !== undefined) {
      metaDir = argv[i + 1] ?? metaDir;
      i += 1;
    } else if (arg === "--lua-dir" && argv[i + 1] !== undefined) {
      luaDataDir = argv[i + 1];
      i += 1;
    } else if (arg === "--baseline-fp" && argv[i + 1] !== undefined) {
      baselineFingerprintsPath = argv[i + 1];
      i += 1;
    } else if (arg === "--out" && argv[i + 1] !== undefined) {
      outDir = argv[i + 1];
      i += 1;
    } else if (arg === "--patch" && argv[i + 1] !== undefined) {
      poe2Patch = argv[i + 1] ?? poe2Patch;
      i += 1;
    } else if (arg !== undefined) {
      console.error(`Unknown argument: ${arg}`);
      return 1;
    }
  }

  try {
    const res = runRegeneratePipeline({
      metaDir,
      poe2Patch,
      writeGz,
      ...(luaDataDir !== undefined ? { luaDataDir } : {}),
      ...(baselineFingerprintsPath !== undefined ? { baselineFingerprintsPath } : {}),
      ...(outDir !== undefined ? { outDir } : {}),
    });
    if (json) {
      console.log(
        JSON.stringify(
          {
            ok: res.ok,
            overallHash: res.fingerprints.overallHash,
            tableCount: Object.keys(res.fingerprints.tables).length,
            missingTranslations: res.statMap.missingTranslations.length,
            breakingViolations: res.fingerprintCheck?.breakingViolations ?? [],
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `POE2 DATA PIPELINE: ok=${res.ok} hash=${res.fingerprints.overallHash.slice(0, 12)} tables=${Object.keys(res.fingerprints.tables).length} missingL10n=${res.statMap.missingTranslations.length}`,
      );
    }
    return res.ok ? 0 : 1;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`data-pipeline error: ${msg}`);
    return 1;
  }
}

const isMainEntry =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainEntry) {
  process.exitCode = runRegenerateCli(process.argv.slice(2));
}
