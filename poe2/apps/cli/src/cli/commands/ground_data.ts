// SPDX-License-Identifier: GPL-3.0-only
import path from "node:path";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { type DataQueryKind, groundQuery, queryGameData } from "@pob4agents/importers";
import { resolveEngineRoot } from "@pob4agents/updater";
import { parseIntFlag, parseSubFlags } from "../args.js";
import { emitCommandOutput } from "../output.js";
import { resolveEffectiveAssetsDir } from "../ssot_assets.js";
import type { CliCommandContext, CliCommandRegistry } from "../types.js";
import { parseTrade2RealmFlag } from "./trade_helpers.js";

const VALID_DATA_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "gem",
  "unique",
  "mod",
  "base",
  "rune",
  "companion",
  "translate",
  "tree",
]);

function isDataQueryKind(value: string): value is DataQueryKind {
  return VALID_DATA_SUBCOMMANDS.has(value);
}

function readStr(obj: Readonly<Record<string, unknown>>, key: string, fallback = ""): string {
  const val = obj[key];
  return typeof val === "string" ? val : fallback;
}

function handleGroundCommand(ctx: CliCommandContext): number {
  const parsed = parseSubFlags(
    ctx.subArgs,
    {
      strings: ["--category", "--limit", "--patch"],
    },
    "ground",
  );
  const query = parsed.positionals.join(" ").trim();
  if (query.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "ground requires a query string (e.g. `pob2 ground armour` or `pob2 ground spirit`).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const limit =
    parseIntFlag(parsed.strings.get("--limit"), "--limit", { min: 1, max: 50, fallback: 5 }) ?? 5;
  const category = parsed.strings.get("--category");
  const patch = parsed.strings.get("--patch");

  const effectiveAssetsDir = resolveEffectiveAssetsDir({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const res = groundQuery(query, {
    assetsDir: effectiveAssetsDir,
    category,
    limit,
    patch,
  });

  const lines = [
    `### PoE2 ${res.patch} Mechanics Grounding (\`${res.query}\`, ${res.elapsedMs.toFixed(2)} ms, ${res.count} card(s))`,
  ];
  for (const w of res.warnings) {
    lines.push(`> [WARN/${w.ruleId}] ${w.warning} (${w.sourceRef})`);
  }
  if (res.cards.length === 0) {
    lines.push("- No verified mechanics fact card matched this query.");
  }
  for (const c of res.cards) {
    lines.push(`\n#### ${c.title} (\`${c.slug}\` · ${c.category})`);
    lines.push(`- **Live Rule**: ${c.poe2LiveRule}`);
    if (c.formulaExpr) {
      lines.push(`- **Formula**: \`${c.formulaExpr}\``);
    }
    lines.push(`- **PoE1 / Stale Trap**: ${c.poe1OrStaleTrap}`);
    lines.push(`- **Source**: \`${c.sourceRef}\` (patch \`${c.patchVerified}\`)`);
  }

  return emitCommandOutput(ctx, { ...res }, lines.join("\n"));
}

function handleDataGroup(ctx: CliCommandContext): number {
  const rawKind = ctx.subArgs[0]?.trim().toLowerCase();
  if (rawKind === undefined || !isDataQueryKind(rawKind)) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      rawKind === undefined
        ? "Missing data subcommand. Expected one of: gem, unique, mod, base, rune, companion, translate, tree."
        : `Unknown data subcommand '${rawKind}'. Expected one of: gem, unique, mod, base, rune, companion, translate, tree.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const parsed = parseSubFlags(
    ctx.subArgs.slice(1),
    {
      booleans: ["--tameable"],
      strings: ["--realm", "--limit", "--max-spirit", "--engine-dir", "--spectres-lua"],
    },
    `data ${rawKind}`,
  );
  const query = parsed.positionals.join(" ").trim();
  const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
  const limit =
    parseIntFlag(parsed.strings.get("--limit"), "--limit", { min: 1, max: 100, fallback: 20 }) ??
    20;
  const maxSpirit = parseIntFlag(parsed.strings.get("--max-spirit"), "--max-spirit", {
    min: 0,
    max: 1000,
  });
  const engineDirRaw = parsed.strings.get("--engine-dir");
  const spectresRaw = parsed.strings.get("--spectres-lua");
  const engineDir =
    engineDirRaw !== undefined
      ? path.resolve(ctx.cwd, engineDirRaw)
      : resolveEngineRoot(ctx.runtimeDir, { env: ctx.env, platform: ctx.options.platform });

  const effectiveAssetsDir = resolveEffectiveAssetsDir({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const res = queryGameData(rawKind, query, {
    assetsDir: effectiveAssetsDir,
    engineDir,
    ...(spectresRaw !== undefined ? { spectresLuaPath: path.resolve(ctx.cwd, spectresRaw) } : {}),
    realm,
    limit,
    tameableOnly: parsed.booleans.get("--tameable") === true,
    maxSpirit,
  });

  const lines = [
    `### PoE2 Offline Data — \`${res.kind}\` (query=\`${res.query || "*"}\`, realm=${res.realm}, count=${res.count})`,
  ];
  for (const item of res.items.slice(0, 20)) {
    const label =
      readStr(item, "name") ||
      readStr(item, "en") ||
      readStr(item, "modId") ||
      readStr(item, "id") ||
      readStr(item, "entryType") ||
      "entry";
    const extra =
      readStr(item, "zhCn") ||
      readStr(item, "localizedName") ||
      readStr(item, "baseType") ||
      readStr(item, "slug") ||
      readStr(item, "text");
    lines.push(`- ${label}${extra ? ` — ${extra}` : ""}`);
  }
  if (res.r05Disclosure !== undefined) {
    lines.push(`- ${res.r05Disclosure}`);
  }
  for (const w of res.warnings) {
    lines.push(`- [warning] ${w}`);
  }
  return emitCommandOutput(ctx, { ...res }, lines.join("\n"));
}

export function registerGroundAndDataCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "ground",
    summary:
      "Fast (<15ms, daemon-free) PoE2 0.5.5+ mechanics grounding, formulas, and trap checks.",
    usage: "<query...> [--category <cat>] [--limit 5]",
    handler: handleGroundCommand,
  });

  registry.register({
    name: "data",
    summary:
      "Offline PoE2 encyclopedia (#40 & #20 619 Spectres/Beasts): gem, unique, mod, base, rune, companion, translate, tree.",
    usage:
      "<gem|unique|mod|base|rune|companion|translate|tree> [<query...>] [--realm intl|tw|cn] [--limit 20]",
    subcommands: [
      {
        name: "gem",
        usage: "[<query>] [--limit 20]",
        summary: "Search PoE2 active & support gems.",
      },
      {
        name: "unique",
        usage: "[<query>] [--realm intl|tw|cn] [--limit 20]",
        summary: "Search PoE2 unique items & tablet uniques.",
      },
      {
        name: "mod",
        usage: "[<query>] [--limit 20]",
        summary: "Search PoE2 crafting mod pool summaries.",
      },
      {
        name: "base",
        usage: "[<query>] [--realm intl|tw|cn] [--limit 20]",
        summary: "Search PoE2 item/tablet/relic bases (with stale-base warnings).",
      },
      {
        name: "rune",
        usage: "[<query>] [--limit 20]",
        summary: "Search PoE2 runes, soul cores, and idols.",
      },
      {
        name: "companion",
        usage: "[<query>] [--tameable] [--max-spirit <N>] [--limit 20]",
        summary: "Query 619 PoE2 Spectres & Tame Beasts (#20, R-05 factual).",
      },
      {
        name: "translate",
        usage: "<term> [--realm intl|tw|cn] [--limit 20]",
        summary: "Tri-realm EN/TW/CN term & stat translation lookup.",
      },
      {
        name: "tree",
        usage: "[<query>] [--limit 20]",
        summary: "Search passive tree notables, classes, and jewel sockets.",
      },
    ],
    handler: handleDataGroup,
  });
}
