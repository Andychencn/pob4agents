// SPDX-License-Identifier: GPL-3.0-only
import { performance } from "node:perf_hooks";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { lockSecurableQuery, priceSingleItem } from "@pob4agents/importers";
import {
  type BuildStatsSnapshot,
  canonicalUniqueName,
  compileTabletRegex,
  extractBuildStatsSnapshot,
  inspectTablet,
  parseBudget,
  parseRealm,
  parseStrategy,
  planTablet,
  STRATEGY_BASES,
  TABLET_UNIQUE_BASE_MAP,
  type TabletRegexPreset,
} from "@pob4agents/solvers";
import { parseIntFlag, parseSubFlags } from "../args.js";
import { resolveCliInput } from "../clipboard.js";
import { loadTrade2MetaBundle, parseJsonOrFile } from "../data_loader.js";
import { emitCommandOutput } from "../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../types.js";
import { createCliTrade2Session } from "./trade_helpers.js";

function parseReforgeUsesCsv(raw: string): readonly [number, number, number] {
  const parts = raw
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length !== 3) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Option '--reforge-uses' expects 3 comma-separated integers (e.g. '3,3,4'), got '${raw}'.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Invalid integer '${part}' in '--reforge-uses=${raw}'.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    nums.push(Number.parseInt(part, 10));
  }
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0];
}

function parseTabletPreset(raw: string | undefined): TabletRegexPreset {
  if (raw === undefined) {
    return "strategy";
  }
  const low = raw.trim().toLowerCase();
  if (low === "strategy" || low === "full_charge" || low === "safe_exclude") {
    return low;
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    `Unsupported --preset '${raw}' (expected strategy|full_charge|safe_exclude).`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

function handleTabletPlan(ctx: CliCommandContext, args: readonly string[]): number {
  const parsed = parseSubFlags(
    args,
    {
      strings: [
        "--strategy",
        "--realm",
        "--waystone-mods",
        "--budget",
        "--build-summary",
        "--unique",
        "--min-uses",
        "--meta-dir",
      ],
    },
    "tablet plan",
  );

  const stratRaw = parsed.strings.get("--strategy");
  if (stratRaw === undefined || stratRaw.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "tablet plan requires --strategy <breach|ritual|abyss|delirium|expedition|boss|temple|xp|safe>.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const stratRes = parseStrategy(stratRaw);
  if (!stratRes.ok) {
    throw stratRes.error;
  }
  const realmRes = parseRealm(parsed.strings.get("--realm") ?? "intl");
  if (!realmRes.ok) {
    throw realmRes.error;
  }
  const budgetRes = parseBudget(parsed.strings.get("--budget") ?? "mid");
  if (!budgetRes.ok) {
    throw budgetRes.error;
  }

  const waystoneMods =
    parseIntFlag(parsed.strings.get("--waystone-mods"), "--waystone-mods", {
      min: 0,
      max: 12,
      fallback: 6,
    }) ?? 6;
  const minUses = parseIntFlag(parsed.strings.get("--min-uses"), "--min-uses", {
    min: 1,
    max: 10,
  });
  const uniqueName = parsed.strings.get("--unique");

  let buildSummarySnapshot: BuildStatsSnapshot | undefined;
  const buildSummaryRaw = parsed.strings.get("--build-summary");
  if (buildSummaryRaw !== undefined) {
    const rawDoc = parseJsonOrFile(buildSummaryRaw, ctx.cwd);
    const snapRes = extractBuildStatsSnapshot(rawDoc);
    if (!snapRes.ok) {
      throw snapRes.error;
    }
    buildSummarySnapshot = snapRes.value;
  }

  const metaBundle = loadTrade2MetaBundle(realmRes.value, {
    metaDir: parsed.strings.get("--meta-dir") ?? ctx.options.metaDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const plan = planTablet({
    strategy: stratRes.value,
    realm: realmRes.value,
    targetMeta: metaBundle.targetMeta,
    intlMeta: metaBundle.intlMeta,
    waystoneMods,
    budget: budgetRes.value,
    buildSummary: buildSummarySnapshot,
    uniqueName: uniqueName ?? null,
    minUses,
  });

  const canonUnique = canonicalUniqueName(uniqueName);
  const rawCanonBase =
    (canonUnique !== null ? TABLET_UNIQUE_BASE_MAP[canonUnique] : undefined) ??
    STRATEGY_BASES[stratRes.value][0] ??
    null;
  const canonicalBase =
    rawCanonBase !== null && metaBundle.targetMeta.canonicalToLocal.has(rawCanonBase)
      ? rawCanonBase
      : null;
  const localizedBase = plan.recommendedBases[0] ?? null;

  const payload: Record<string, unknown> = {
    ...plan,
    canonicalBase,
    localizedBase,
    uniqueName: plan.uniqueOverride,
  };

  const lines = [
    `### PoE2 Tablet Plan (${plan.strategy} | realm=${plan.realm} | league=${plan.league})`,
    `- Waystone mods: ${plan.waystoneMods} -> unlocked slots: ${plan.unlockedSlots} | budget=${plan.budget}`,
    `- Bases: ${plan.recommendedBases.join(", ")} | minUsesApplied=${plan.minUsesApplied}`,
    `- Instant Buyout URL (securable): ${plan.tradeUrl}`,
  ];
  if (plan.fallbackApplied) {
    lines.push(`- [1.0 Drift Fallback] ${plan.driftWarnings.join(" ; ")}`);
  }
  for (const bw of plan.buildWarnings) {
    lines.push(`- [${bw.severity.toUpperCase()} ${bw.code}] ${bw.message}`);
  }
  return emitCommandOutput(ctx, payload, lines.join("\n"));
}

async function handleTabletInspect(
  ctx: CliCommandContext,
  args: readonly string[],
): Promise<number> {
  const parsed = parseSubFlags(
    args,
    {
      booleans: ["--reforge-mixed-base", "--price", "--clipboard"],
      strings: ["--text", "--file", "--realm", "--reforge-uses", "--meta-dir"],
    },
    "tablet inspect",
  );

  const resolvedInput = resolveCliInput({
    inline: parsed.strings.get("--text") ?? parsed.positionals[0],
    filePath: parsed.strings.get("--file"),
    useClipboard: parsed.booleans.get("--clipboard") === true,
    cwd: ctx.cwd,
    io: ctx.io,
    platform: ctx.options.platform,
    clipboardRunner: ctx.options.clipboardRunner,
  });

  const explicitRealmRaw = parsed.strings.get("--realm");
  const realmRes = parseRealm(explicitRealmRaw ?? "intl");
  if (!realmRes.ok) {
    throw realmRes.error;
  }

  const reforgeRaw = parsed.strings.get("--reforge-uses");
  const reforgeUses = reforgeRaw !== undefined ? parseReforgeUsesCsv(reforgeRaw) : undefined;
  const mixedBase = parsed.booleans.get("--reforge-mixed-base") === true;

  const metaBundle = loadTrade2MetaBundle(realmRes.value, {
    metaDir: parsed.strings.get("--meta-dir") ?? ctx.options.metaDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const inspected = inspectTablet({
    text: resolvedInput.content,
    targetMeta: metaBundle.targetMeta,
    realm: explicitRealmRaw !== undefined ? realmRes.value : undefined,
    reforgeUses,
    reforgeMixedBase: mixedBase,
  });

  const payload: Record<string, unknown> = {
    realm: inspected.realm,
    baseType: inspected.baseType,
    canonicalBase: inspected.canonicalBase,
    rarity: inspected.rarity,
    uniqueName: inspected.uniqueName,
    usesRemaining: inspected.usesRemaining,
    maxUses: inspected.maxUses,
    corrupted: inspected.corrupted,
    cannotUseStandardVaalOrb: inspected.cannotUseStandardVaalOrb,
    prefixCount: inspected.prefixCount,
    suffixCount: inspected.suffixCount,
    openSlots: inspected.openSlots,
    mods: inspected.mods,
    synergyTags: inspected.synergyTags,
    verdict: inspected.verdict,
    weightDisclosure: inspected.weightDisclosure,
    queryPayload: inspected.queryPayload,
    tradeUrl: inspected.tradeUrl,
  };

  if (inspected.reverseRollAudit !== null) {
    payload.reverseRollAudit = inspected.reverseRollAudit;
  }
  if (inspected.reforgeAudit !== null) {
    const u = inspected.reforgeAudit.inputUses;
    payload.reforgeAudit = {
      ...inspected.reforgeAudit,
      ...(u.length === 3 ? { uses: [u[0] ?? 0, u[1] ?? 0, u[2] ?? 0] } : {}),
      mixedBase,
    };
  }
  if (parsed.booleans.get("--price") === true) {
    const session = createCliTrade2Session(ctx);
    const lockedQuery = lockSecurableQuery(inspected.queryPayload);
    const priced = await priceSingleItem({
      realm: inspected.realm,
      league: metaBundle.targetMeta.league,
      queryBody: lockedQuery,
      currency: "exalted",
      offline: session.offline,
      client: session.client,
    });
    payload.price = {
      ...priced,
      ...(priced.note !== undefined ? { note: session.authProvider.redact(priced.note) } : {}),
    };
  }

  const lines = [
    `### PoE2 Tablet Inspect — ${inspected.canonicalBase} (${inspected.rarity}, ${inspected.usesRemaining}/${inspected.maxUses} uses)`,
    `- Verdict: \`${inspected.verdict}\` | Slots: ${inspected.prefixCount}P+${inspected.suffixCount}S (open ${inspected.openSlots.openPrefix}P/${inspected.openSlots.openSuffix}S) | Corrupted=${inspected.corrupted}`,
    `- Trade2 (securable): ${inspected.tradeUrl}`,
    `- ${inspected.weightDisclosure}`,
  ];
  return emitCommandOutput(ctx, payload, lines.join("\n"));
}

function handleTabletRegex(ctx: CliCommandContext, args: readonly string[]): number {
  const parsed = parseSubFlags(
    args,
    {
      strings: [
        "--strategy",
        "--realm",
        "--preset",
        "--max-chars",
        "--bench-iterations",
        "--meta-dir",
      ],
    },
    "tablet regex",
  );
  const stratRaw = parsed.strings.get("--strategy");
  if (stratRaw === undefined || stratRaw.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "tablet regex requires --strategy <breach|ritual|abyss|delirium|expedition|boss|temple|xp|safe>.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const realmRes = parseRealm(parsed.strings.get("--realm") ?? "intl");
  if (!realmRes.ok) {
    throw realmRes.error;
  }
  const preset = parseTabletPreset(parsed.strings.get("--preset"));
  const maxChars = parseIntFlag(parsed.strings.get("--max-chars"), "--max-chars", {
    min: 1,
    max: 50,
    fallback: 50,
  });
  const benchIterations = parseIntFlag(
    parsed.strings.get("--bench-iterations"),
    "--bench-iterations",
    { min: 1, max: 100_000 },
  );

  const metaBundle = loadTrade2MetaBundle(realmRes.value, {
    metaDir: parsed.strings.get("--meta-dir") ?? ctx.options.metaDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const t0 = performance.now();
  let res = compileTabletRegex({
    strategyRaw: stratRaw,
    realm: realmRes.value,
    targetMeta: metaBundle.targetMeta,
    intlMeta: metaBundle.intlMeta,
    preset,
    maxChars,
  });
  if (!res.ok) {
    throw res.error;
  }
  if (benchIterations !== undefined && benchIterations > 1) {
    for (let i = 1; i < benchIterations; i += 1) {
      res = compileTabletRegex({
        strategyRaw: stratRaw,
        realm: realmRes.value,
        targetMeta: metaBundle.targetMeta,
        intlMeta: metaBundle.intlMeta,
        preset,
        maxChars,
      });
    }
  }
  const elapsedMs = Number((performance.now() - t0).toFixed(3));
  if (!res.ok) {
    throw res.error;
  }

  const out: Record<string, unknown> = {
    ...res.value,
    ...(benchIterations !== undefined
      ? {
          bench: {
            iterations: benchIterations,
            elapsedMs,
            perIterMs: Number((elapsedMs / benchIterations).toFixed(4)),
          },
        }
      : {}),
  };

  const md = [
    `### PoE2 Tablet Regex (${res.value.strategy}, realm=${res.value.realm})`,
    `- Regex (${res.value.charCount}/${res.value.maxChars} chars): \`${res.value.regex}\``,
    `- Covered (${res.value.coveredTargets.length}): ${res.value.coveredTargets.join(", ") || "(none)"}`,
    `- Omitted (${res.value.omittedTargets.length}): ${res.value.omittedTargets.join(", ") || "(none)"}`,
  ].join("\n");
  return emitCommandOutput(ctx, out, md);
}

async function handleTabletGroup(ctx: CliCommandContext): Promise<number> {
  const sub = ctx.subArgs[0];
  const rest = ctx.subArgs.slice(1);
  switch (sub) {
    case "plan":
      return handleTabletPlan(ctx, rest);
    case "inspect":
      return handleTabletInspect(ctx, rest);
    case "regex":
      return handleTabletRegex(ctx, rest);
    default:
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        sub === undefined
          ? "Missing tablet subcommand. Expected one of: plan, inspect, regex."
          : `Unknown tablet subcommand '${sub}'. Expected one of: plan, inspect, regex.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
  }
}

export function registerTabletCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "tablet",
    summary:
      "Map Device Tablet tri-realm planner, Ctrl+C inspector, and <=50-char regex compressor.",
    usage: "<plan|inspect|regex> [options]",
    subcommands: [
      {
        name: "plan",
        usage:
          "--strategy <S> [--realm intl|tw|cn] [--waystone-mods N] [--budget starter|mid|endgame] [--build-summary <path|json>] [--unique <name>] [--min-uses N]",
        summary:
          "Plan tablet slots, build amplifier warnings, and securable Trade2 links (with 1.0 drift fallback).",
      },
      {
        name: "inspect",
        usage:
          "(--text <txt> | --file <path> | --clipboard) [--realm intl|tw|cn] [--reforge-uses u1,u2,u3] [--reforge-mixed-base] [--price]",
        summary:
          "Parse EN/TW/CN tablet Ctrl+C text, reverse-roll audit, 3-to-1 reforge math, and R-10 disclosure.",
      },
      {
        name: "regex",
        usage:
          "--strategy <S> [--realm intl|tw|cn] [--preset strategy|full_charge|safe_exclude] [--bench-iterations N]",
        summary: "Compile <=50-rune decoy-safe tablet regex for in-game stash search.",
      },
    ],
    handler: handleTabletGroup,
  });
}
