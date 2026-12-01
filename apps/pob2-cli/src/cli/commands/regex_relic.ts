import { performance } from "node:perf_hooks";
import { AppError, EXIT_CODES, parseCsvTokens } from "@pob4agents/core";
import {
  compileStarterVendorRegex,
  compileWaystoneRegex,
  parseRealm,
  RELIC_R10_DISCLOSURE,
  reconstructRelicPlacements,
  type StarterCurrency,
  solveRelicPool,
} from "@pob4agents/solvers";
import { parseIntFlag, parseSubFlags } from "../args.js";
import { loadRelicPoolDoc, loadWaystoneBricks } from "../data_loader.js";
import { emitCommandOutput } from "../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../types.js";

function parseStarterCurrency(raw: string | undefined): StarterCurrency | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const low = raw.trim().toLowerCase();
  if (low === "exalted" || low === "chaos" || low === "divine") {
    return low;
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    `Unsupported --currency '${raw}' (expected exalted|chaos|divine).`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

function handleRegexWaystone(ctx: CliCommandContext, args: readonly string[]): number {
  const parsed = parseSubFlags(
    args,
    {
      strings: [
        "--avoid",
        "--min-quant",
        "--min-pack",
        "--realm",
        "--max-chars",
        "--bench-iterations",
        "--bricks-file",
      ],
    },
    "regex waystone",
  );

  const realmRes = parseRealm(parsed.strings.get("--realm") ?? "intl");
  if (!realmRes.ok) {
    throw realmRes.error;
  }
  const avoidKeys = parseCsvTokens(parsed.strings.get("--avoid"));
  const minQuant = parseIntFlag(parsed.strings.get("--min-quant"), "--min-quant", { min: 0 });
  const minPack = parseIntFlag(parsed.strings.get("--min-pack"), "--min-pack", { min: 0 });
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

  if (avoidKeys.length === 0 && minQuant === undefined && minPack === undefined) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "regex waystone requires --avoid <b1,b2,...> and/or --min-quant / --min-pack.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const bricksDoc = loadWaystoneBricks({
    bricksPath: parsed.strings.get("--bricks-file") ?? ctx.options.bricksPath,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const t0 = performance.now();
  let res = compileWaystoneRegex({
    bricksDoc,
    realm: realmRes.value,
    avoidKeys,
    minQuant,
    minPack,
    maxChars,
  });
  if (!res.ok) {
    throw res.error;
  }
  if (benchIterations !== undefined && benchIterations > 1) {
    for (let i = 1; i < benchIterations; i += 1) {
      res = compileWaystoneRegex({
        bricksDoc,
        realm: realmRes.value,
        avoidKeys,
        minQuant,
        minPack,
        maxChars,
      });
    }
  }
  const elapsedMs = Number((performance.now() - t0).toFixed(3));
  if (!res.ok) {
    throw res.error;
  }

  const nf = res.value.numericFilters;
  const normalizedNumericFilters: Record<string, unknown> = {
    minQuant: nf.minQuant,
    ...(nf.minQuantRegex !== null ? { minQuantRegex: nf.minQuantRegex } : {}),
    minPack: nf.minPack,
    ...(nf.minPackRegex !== null ? { minPackRegex: nf.minPackRegex } : {}),
  };

  const payload: Record<string, unknown> = {
    ...res.value,
    numericFilters: normalizedNumericFilters,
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
    `### PoE2 Waystone Regex (realm=${res.value.realm})`,
    `- Regex (${res.value.charCount}/${res.value.maxChars} chars): \`${res.value.regex}\``,
    `- Covered (${res.value.coveredTargets.length}): ${res.value.coveredTargets.join(", ") || "(none)"}`,
    `- Omitted (${res.value.omittedTargets.length}): ${res.value.omittedTargets.join(", ") || "(none)"}`,
  ].join("\n");
  return emitCommandOutput(ctx, payload, md);
}

function handleRegexStarter(ctx: CliCommandContext, args: readonly string[]): number {
  const parsed = parseSubFlags(
    args,
    {
      strings: ["--want", "--avoid", "--max-level", "--currency", "--realm", "--max-chars"],
    },
    "regex starter",
  );
  const realmRes = parseRealm(parsed.strings.get("--realm") ?? "intl");
  if (!realmRes.ok) {
    throw realmRes.error;
  }
  const wantedKeys = parseCsvTokens(parsed.strings.get("--want"));
  const avoidKeys = parseCsvTokens(parsed.strings.get("--avoid"));
  const maxLevel = parseIntFlag(parsed.strings.get("--max-level"), "--max-level", {
    min: 1,
    max: 100,
  });
  const currency = parseStarterCurrency(parsed.strings.get("--currency"));
  const maxChars = parseIntFlag(parsed.strings.get("--max-chars"), "--max-chars", {
    min: 1,
    max: 50,
    fallback: 50,
  });

  const res = compileStarterVendorRegex({
    realm: realmRes.value,
    wantedKeys: wantedKeys.length > 0 ? wantedKeys : undefined,
    avoidKeys: avoidKeys.length > 0 ? avoidKeys : undefined,
    maxLevel,
    currency,
    maxChars,
  });
  if (!res.ok) {
    throw res.error;
  }

  const md = [
    `### PoE2 Starter Vendor Regex (realm=${res.value.realm})`,
    `- Regex (${res.value.charCount}/${res.value.maxChars} chars): \`${res.value.regex}\``,
    `- Covered (${res.value.coveredTargets.length}): ${res.value.coveredTargets.join(", ") || "(none)"}`,
  ].join("\n");
  return emitCommandOutput(ctx, { ...res.value }, md);
}

function handleRegexGroup(ctx: CliCommandContext): number {
  const sub = ctx.subArgs[0];
  const rest = ctx.subArgs.slice(1);
  switch (sub) {
    case "waystone":
      return handleRegexWaystone(ctx, rest);
    case "starter":
      return handleRegexStarter(ctx, rest);
    default:
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        sub === undefined
          ? "Missing regex subcommand. Expected one of: waystone, starter."
          : `Unknown regex subcommand '${sub}'. Expected one of: waystone, starter.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
  }
}

function handleRelicPlan(ctx: CliCommandContext, args: readonly string[]): number {
  const parsed = parseSubFlags(
    args,
    {
      strings: ["--pool", "--bench-iterations"],
    },
    "relic plan",
  );
  const benchIterations = parseIntFlag(
    parsed.strings.get("--bench-iterations"),
    "--bench-iterations",
    { min: 1, max: 50 },
  );

  const poolDoc = loadRelicPoolDoc(parsed.strings.get("--pool"), {
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const t0 = performance.now();
  let solved = solveRelicPool(poolDoc);
  if (benchIterations !== undefined && benchIterations > 1) {
    for (let i = 1; i < benchIterations; i += 1) {
      solved = solveRelicPool(poolDoc);
    }
  }
  const elapsedMs = Number((performance.now() - t0).toFixed(3));

  const best = solved.top5[0];
  const bestPlacements =
    best !== undefined
      ? (reconstructRelicPlacements(poolDoc.board, poolDoc.relics, best.relicIds) ?? [])
      : [];

  const payload: Record<string, unknown> = {
    board: poolDoc.board,
    poolCount: poolDoc.relics.length,
    bestScore: solved.bestScore,
    top5: solved.top5,
    bestPlacements,
    nodesExplored: solved.nodesExplored,
    weightDisclosure: RELIC_R10_DISCLOSURE,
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

  const lines = [
    `### PoE2 Sekhema Relic 2D Exact-Cover Plan (${poolDoc.board.rows}x${poolDoc.board.cols}, ${poolDoc.board.legalCells} legal cells)`,
    `- Pool size: ${poolDoc.relics.length} | Best score: **${solved.bestScore}** | Nodes explored: ${solved.nodesExplored}`,
  ];
  if (best !== undefined) {
    lines.push(
      `- Top layout (${best.cellsUsed}/${poolDoc.board.legalCells} cells): ${best.relicIds.join(", ")}`,
    );
  }
  lines.push(`- ${RELIC_R10_DISCLOSURE}`);
  return emitCommandOutput(ctx, payload, lines.join("\n"));
}

function handleRelicGroup(ctx: CliCommandContext): number {
  const sub = ctx.subArgs[0];
  const rest = ctx.subArgs.slice(1);
  if (sub === "plan") {
    return handleRelicPlan(ctx, rest);
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    sub === undefined
      ? "Missing relic subcommand. Expected: plan."
      : `Unknown relic subcommand '${sub}'. Expected: plan.`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

export function registerRegexAndRelicCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "regex",
    summary: "Tri-realm <=50-rune regex compressor for Waystone rolling and starter vendor checks.",
    usage: "<waystone|starter> [options]",
    subcommands: [
      {
        name: "waystone",
        usage:
          "--avoid <b1,b2,...> [--min-quant N] [--min-pack N] [--realm intl|tw|cn] [--bench-iterations N]",
        summary: "Compile <=50-rune decoy-safe Waystone brick filter with exact gteIntRegex(N).",
      },
      {
        name: "starter",
        usage:
          "[--want <k1,k2,...>] [--max-level N] [--currency exalted|chaos|divine] [--realm intl|tw|cn]",
        summary: "Compile <=50-rune campaign vendor regex.",
      },
    ],
    handler: handleRegexGroup,
  });

  registry.register({
    name: "relic",
    summary: "Sekhema Trial 18-slot Relic 2D exact-cover planner (Workload S2).",
    usage: "plan [--pool <path>] [--bench-iterations N]",
    subcommands: [
      {
        name: "plan",
        usage: "[--pool <path>] [--bench-iterations N]",
        summary: "Solve 2D exact-cover relic board packing and reconstruct exact cell coordinates.",
      },
    ],
    handler: handleRelicGroup,
  });
}
