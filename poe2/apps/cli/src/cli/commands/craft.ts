// SPDX-License-Identifier: GPL-3.0-only
import { orchestrateBuyVsCraft } from "@pob4agents/analyzer";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import {
  CraftMdpSolver,
  computeIlvlSweetspot,
  computeMatchedTiersForState,
  computeNextStepOutcomes,
  createCraftingState,
  defaultRarityForLever,
  inspectBasePool,
  inspectItemText,
  PriceBook,
} from "@pob4agents/craft";
import { TRADE2_LOCKED_STATUS } from "@pob4agents/schema";
import { parseFloatFlag, parseIntFlag, parseSubFlags } from "../args.js";
import { resolveCliInput } from "../clipboard.js";
import { loadCraftEngine } from "../data_loader.js";
import { emitCommandOutput } from "../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../types.js";
import {
  formatCraftPlanMarkdown,
  formatInspectMarkdown,
  formatSweetspotMarkdown,
  serializeInspectionReport,
} from "./craft_format.js";
import { runCraftBuyVsCraftCommand, runCraftForSlotCommand } from "./craft_m2_m3.js";
import {
  createCliSecurableMarketPricer,
  cxToCraftPriceBook,
  parseTrade2RealmFlag,
  resolveCliCxPriceBook,
  resolveDefaultLeagueForRealm,
} from "./trade_helpers.js";

function rejectLegacyCraftTarget(args: readonly string[]): void {
  for (const token of args) {
    if (token === "--") {
      break;
    }
    if (token === "--target" || token.startsWith("--target=")) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "`pob2 craft` uses repeatable `--want <mod>` for target modifiers (`--target` is reserved for daemon build slots).",
        {
          exitCode: EXIT_CODES.INVALID_ARGS,
          hint: 'Replace `--target` with `--want`, e.g. `--want "T2 maximum Life"`.',
          ruleId: "POE2_CLI_CRAFT_TARGET_TO_WANT",
        },
      );
    }
  }
}

function handleCraftInspect(ctx: CliCommandContext, args: readonly string[]): number {
  const parsed = parseSubFlags(
    args,
    {
      booleans: ["--clipboard"],
      strings: ["--text", "--file", "--base", "--ilvl", "--lever"],
      multiples: ["--omen"],
    },
    "craft inspect",
  );
  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const baseOverride = parsed.strings.get("--base");
  const ilvlOverride = parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", { min: 1, max: 100 });
  const textArg = parsed.strings.get("--text") ?? parsed.positionals[0];
  const fileArg = parsed.strings.get("--file");
  const useClipboard = parsed.booleans.get("--clipboard") === true;

  if (textArg === undefined && fileArg === undefined && !useClipboard) {
    if (baseOverride === undefined) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "craft inspect requires --text, --file, --clipboard, or --base <BaseName>.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const leverFlag = parsed.strings.get("--lever");
    const omensFlag = parsed.multiples.get("--omen");
    const baseReport = inspectBasePool(baseOverride, engine, {
      ...(ilvlOverride !== undefined ? { ilvl: ilvlOverride } : {}),
      ...(leverFlag !== undefined ? { leverName: leverFlag } : {}),
      ...(omensFlag !== undefined ? { omens: omensFlag } : {}),
    });
    const md = [
      `### PoE2 ${baseReport.patch} Base Pool — ${baseReport.baseType} (\`${baseReport.baseSlug}\`, ilvl ${baseReport.ilvl})`,
      `- Category: ${baseReport.itemCategory} | Slots: ${baseReport.maxPrefixes}P/${baseReport.maxSuffixes}S | Measured weights: ${baseReport.hasMeasuredWeights}`,
      `- Families: ${baseReport.outcomesReport.familyCount} | Total weight: ${baseReport.outcomesReport.totalPoolWeight}`,
    ].join("\n");
    return emitCommandOutput(ctx, { ...baseReport }, md);
  }

  const resolved = resolveCliInput({
    inline: textArg,
    filePath: fileArg,
    useClipboard,
    cwd: ctx.cwd,
    io: ctx.io,
    platform: ctx.options.platform,
    clipboardRunner: ctx.options.clipboardRunner,
  });

  const rep = inspectItemText(resolved.content, engine, {
    ...(baseOverride !== undefined ? { baseOverride } : {}),
    ...(ilvlOverride !== undefined ? { ilvlOverride } : {}),
  });
  return emitCommandOutput(ctx, serializeInspectionReport(rep), formatInspectMarkdown(rep));
}

function handleCraftOdds(ctx: CliCommandContext, args: readonly string[]): number {
  rejectLegacyCraftTarget(args);
  const parsed = parseSubFlags(
    args,
    {
      booleans: ["--outcomes", "--clipboard"],
      strings: ["--base", "--ilvl", "--lever", "--text", "--file"],
      multiples: ["--want", "--omen", "--exclude"],
    },
    "craft odds",
  );
  const baseName = parsed.strings.get("--base");
  if (baseName === undefined || baseName.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft odds requires --base <BaseName>.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }
  const wants = parsed.multiples.get("--want") ?? [];
  const showOutcomes = parsed.booleans.get("--outcomes") === true;
  if (wants.length === 0 && !showOutcomes) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Specify at least one '--want <mod>' or pass '--outcomes' for the full ModFamily probability distribution.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const ilvl =
    parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", {
      min: 1,
      max: 100,
      fallback: 82,
    }) ?? 82;
  const lever = parsed.strings.get("--lever");
  const omens = parsed.multiples.get("--omen") ?? [];
  const excluded = parsed.multiples.get("--exclude") ?? [];
  const textArg = parsed.strings.get("--text");
  const fileArg = parsed.strings.get("--file");
  const useClipboard = parsed.booleans.get("--clipboard") === true;

  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  const state =
    textArg !== undefined || fileArg !== undefined || useClipboard
      ? inspectItemText(
          resolveCliInput({
            inline: textArg,
            filePath: fileArg,
            useClipboard,
            cwd: ctx.cwd,
            io: ctx.io,
            platform: ctx.options.platform,
            clipboardRunner: ctx.options.clipboardRunner,
          }).content,
          engine,
          { baseOverride: baseName, ilvlOverride: ilvl },
        ).state
      : createCraftingState(engine.resolveBase(baseName), ilvl, {
          rarity:
            lever !== undefined ? defaultRarityForLever(engine.resolveLever(lever)) : "NORMAL",
        });

  const outcomesPayload = showOutcomes
    ? computeNextStepOutcomes(engine, state, {
        ...(lever !== undefined ? { leverName: lever } : {}),
        omens,
      })
    : null;

  if (showOutcomes && wants.length === 0 && outcomesPayload !== null) {
    const md = `PoE2 ${engine.patch} ${state.base.name} (ilvl ${state.ilvl}) outcomes: ${outcomesPayload.familyCount} families, totalWeight=${outcomesPayload.totalPoolWeight}`;
    return emitCommandOutput(ctx, { ...outcomesPayload }, md);
  }

  const targetSpecs = wants.map((w) => engine.resolveTarget(state.base.poe2dbSlug, w, state.ilvl));
  const targetIds = new Set<string>();
  for (const ts of targetSpecs) {
    for (const id of ts.matchingModIds) {
      targetIds.add(id);
    }
  }

  if (lever !== undefined) {
    const ev = engine.evaluateAction(state, targetIds, lever, omens);
    const matchedTiers = computeMatchedTiersForState(engine, state, targetSpecs, {
      leverName: lever,
      omens,
    });
    const payload: Record<string, unknown> = {
      patch: engine.patch,
      base: state.base.name,
      baseSlug: state.base.poe2dbSlug,
      ilvl: state.ilvl,
      matchedTiers,
      evaluation: {
        lever: ev.lever.name,
        omens: ev.omens.map((o) => o.name),
        hitProbability: ev.hitProbability,
        targetWeight: ev.targetWeight,
        eligiblePoolWeight: ev.eligiblePoolWeight,
        collateralRemoveProbability: ev.collateralRemoveProbability,
        weightConfidence: ev.weightConfidence,
        notes: ev.notes,
        whittling: ev.whittling,
      },
      ...(outcomesPayload !== null
        ? {
            totalPoolWeight: outcomesPayload.totalPoolWeight,
            familyCount: outcomesPayload.familyCount,
            outcomes: outcomesPayload.outcomes,
          }
        : {}),
    };
    const md = `[${engine.patch}] ${ev.lever.name} -> hit ${(ev.hitProbability * 100).toFixed(4)}% (${ev.targetWeight}/${ev.eligiblePoolWeight}) | confidence=${ev.weightConfidence}`;
    return emitCommandOutput(ctx, payload, md);
  }

  const solver = new CraftMdpSolver(engine);
  const pb = PriceBook.build(undefined, excluded.length > 0 ? { excluded } : undefined);
  const actions = solver.evaluateNextActions(state, targetSpecs, pb);
  const matchedTiers = computeMatchedTiersForState(engine, state, targetSpecs, { omens });
  const payload: Record<string, unknown> = {
    patch: engine.patch,
    base: state.base.name,
    baseSlug: state.base.poe2dbSlug,
    ilvl: state.ilvl,
    matchedTiers,
    actions,
    ...(pb.warnings.length > 0 ? { warnings: pb.warnings } : {}),
    ...(outcomesPayload !== null
      ? {
          totalPoolWeight: outcomesPayload.totalPoolWeight,
          familyCount: outcomesPayload.familyCount,
          outcomes: outcomesPayload.outcomes,
        }
      : {}),
  };
  const top = actions[0];
  const md =
    top !== undefined
      ? `[${engine.patch}] ${state.base.name} (ilvl ${state.ilvl}): top action ${top.lever} (${(top.hitProbability * 100).toFixed(3)}%, ${top.stepCostEx.toFixed(2)} Ex) across ${actions.length} candidate(s).`
      : `[${engine.patch}] ${state.base.name} (ilvl ${state.ilvl}): no eligible candidate actions found.`;
  return emitCommandOutput(ctx, payload, md);
}

async function handleCraftPlan(ctx: CliCommandContext, args: readonly string[]): Promise<number> {
  rejectLegacyCraftTarget(args);
  const parsed = parseSubFlags(
    args,
    {
      booleans: ["--compare-market"],
      strings: [
        "--base",
        "--ilvl",
        "--base-cost",
        "--buy-price",
        "--fractured-buyout",
        "--sims",
        "--seed",
        "--realm",
        "--league",
      ],
      multiples: ["--want", "--exclude"],
    },
    "craft plan",
  );
  const baseName = parsed.strings.get("--base");
  const wants = parsed.multiples.get("--want") ?? [];
  if (baseName === undefined || baseName.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft plan requires --base <BaseName>.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }
  if (wants.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft plan requires at least one --want <mod>.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }

  const ilvl =
    parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", { min: 1, max: 100, fallback: 82 }) ?? 82;
  const baseCostEx =
    parseFloatFlag(parsed.strings.get("--base-cost"), "--base-cost", { min: 0, fallback: 2.0 }) ??
    2.0;
  const buyPriceEx = parseFloatFlag(parsed.strings.get("--buy-price"), "--buy-price", { min: 0 });
  const fracturedBuyoutEx = parseFloatFlag(
    parsed.strings.get("--fractured-buyout"),
    "--fractured-buyout",
    { min: 0 },
  );
  const nSims =
    parseIntFlag(parsed.strings.get("--sims"), "--sims", { min: 10, max: 50_000, fallback: 600 }) ??
    600;
  const seed = parseIntFlag(parsed.strings.get("--seed"), "--seed", { fallback: 42 }) ?? 42;
  const excluded = parsed.multiples.get("--exclude") ?? [];
  const compareMarket = parsed.booleans.get("--compare-market") === true;

  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });

  if (compareMarket) {
    const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
    const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
    const cxBook = await resolveCliCxPriceBook(ctx, league);
    const pricer = createCliSecurableMarketPricer(ctx, realm, league, cxBook);
    const pb = cxToCraftPriceBook(cxBook, excluded);
    const bvc = await orchestrateBuyVsCraft({
      engine,
      baseName,
      ilvl,
      targets: wants,
      realm,
      pricer,
      priceBook: pb,
      baseCostEx,
      nSims,
      seed,
    });
    return emitCommandOutput(
      ctx,
      {
        ...bvc.normalPlan,
        securableLocked: true,
        authTier: bvc.authTier,
        buyVsCraft: bvc.comparison,
        finishedQuote: bvc.finishedQuote,
        fracturedQuote: bvc.fracturedQuote,
      },
      formatCraftPlanMarkdown(bvc.normalPlan, "PoE2 Crafting MDP Plan (Buy-vs-Craft)"),
    );
  }

  const solver = new CraftMdpSolver(engine);
  const plan = solver.planCraft(baseName, ilvl, wants, {
    baseCostEx,
    buyPriceEx: buyPriceEx ?? null,
    fracturedBaseBuyoutEx: fracturedBuyoutEx ?? null,
    excluded: excluded.length > 0 ? excluded : null,
    nSims,
    seed,
  });

  return emitCommandOutput(
    ctx,
    { ...plan },
    formatCraftPlanMarkdown(plan, "PoE2 Crafting MDP Plan"),
  );
}

async function handleCraftNext(ctx: CliCommandContext, args: readonly string[]): Promise<number> {
  rejectLegacyCraftTarget(args);
  const parsed = parseSubFlags(
    args,
    {
      booleans: ["--protect-existing", "--clipboard", "--compare-market"],
      strings: [
        "--text",
        "--file",
        "--base",
        "--ilvl",
        "--base-cost",
        "--buy-price",
        "--sims",
        "--seed",
        "--realm",
        "--league",
      ],
      multiples: ["--want", "--exclude"],
    },
    "craft next",
  );
  const wants = parsed.multiples.get("--want") ?? [];
  if (wants.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft next requires at least one --want <mod>.",
      {
        exitCode: EXIT_CODES.INVALID_ARGS,
      },
    );
  }

  const resolved = resolveCliInput({
    inline: parsed.strings.get("--text") ?? parsed.positionals[0],
    filePath: parsed.strings.get("--file"),
    useClipboard: parsed.booleans.get("--clipboard") === true,
    cwd: ctx.cwd,
    io: ctx.io,
    platform: ctx.options.platform,
    clipboardRunner: ctx.options.clipboardRunner,
  });
  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });
  const baseOverride = parsed.strings.get("--base");
  const ilvlOverride = parseIntFlag(parsed.strings.get("--ilvl"), "--ilvl", { min: 1, max: 100 });
  const rep = inspectItemText(resolved.content, engine, {
    ...(baseOverride !== undefined ? { baseOverride } : {}),
    ...(ilvlOverride !== undefined ? { ilvlOverride } : {}),
  });

  let buyPriceEx =
    parseFloatFlag(parsed.strings.get("--buy-price"), "--buy-price", { min: 0 }) ?? null;
  let marketQuote: Record<string, unknown> | undefined;
  if (parsed.booleans.get("--compare-market") === true) {
    const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
    const league = resolveDefaultLeagueForRealm(ctx, realm, parsed.strings.get("--league"));
    const pricer = createCliSecurableMarketPricer(ctx, realm, league);
    const q = await pricer.quoteFinishedItem({
      baseName: rep.state.base.name,
      ilvl: rep.state.ilvl,
      targets: wants,
      realm,
      statusOption: TRADE2_LOCKED_STATUS,
    });
    if (buyPriceEx === null && q.medianEx !== null && q.medianEx > 0) {
      buyPriceEx = q.medianEx;
    }
    marketQuote = { ...q };
  }

  const solver = new CraftMdpSolver(engine);
  const excluded = parsed.multiples.get("--exclude") ?? [];
  const plan = solver.planCraft(rep.state.base, rep.state.ilvl, wants, {
    startingState: rep.state,
    protectExisting: parsed.booleans.get("--protect-existing") === true,
    baseCostEx:
      parseFloatFlag(parsed.strings.get("--base-cost"), "--base-cost", { min: 0, fallback: 2.0 }) ??
      2.0,
    buyPriceEx,
    excluded: excluded.length > 0 ? excluded : null,
    nSims:
      parseIntFlag(parsed.strings.get("--sims"), "--sims", {
        min: 10,
        max: 50_000,
        fallback: 400,
      }) ?? 400,
    seed: parseIntFlag(parsed.strings.get("--seed"), "--seed", { fallback: 42 }) ?? 42,
  });

  const md = `${formatInspectMarkdown(rep)}\n\n${formatCraftPlanMarkdown(plan, "PoE2 Next-Step Craft Evaluation")}`;
  return emitCommandOutput(
    ctx,
    {
      ...plan,
      inspection: serializeInspectionReport(rep),
      ...(marketQuote !== undefined ? { marketQuote } : {}),
    },
    md,
  );
}

function handleCraftSweetspot(ctx: CliCommandContext, args: readonly string[]): number {
  rejectLegacyCraftTarget(args);
  const parsed = parseSubFlags(
    args,
    {
      strings: ["--base", "--lever", "--max-ilvl", "--baseline-ilvl", "--max-blocked"],
      multiples: ["--want", "--omen"],
    },
    "craft sweetspot",
  );
  const baseName = parsed.strings.get("--base");
  const wants = parsed.multiples.get("--want") ?? [];
  if (baseName === undefined || baseName.trim().length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft sweetspot requires --base <BaseName>.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (wants.length === 0) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "craft sweetspot requires at least one --want <mod>.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const engine = loadCraftEngine({
    assetsDir: ctx.options.assetsDir,
    cwd: ctx.cwd,
    env: ctx.env,
  });
  const maxSearchIlvl = parseIntFlag(parsed.strings.get("--max-ilvl"), "--max-ilvl", {
    min: 1,
    max: 100,
  });
  const baselineIlvl = parseIntFlag(parsed.strings.get("--baseline-ilvl"), "--baseline-ilvl", {
    min: 1,
    max: 100,
  });
  const maxBlockedMods = parseIntFlag(parsed.strings.get("--max-blocked"), "--max-blocked", {
    min: 1,
    max: 100,
  });
  const leverName = parsed.strings.get("--lever");
  const omens = parsed.multiples.get("--omen");

  const report = computeIlvlSweetspot(engine, baseName, wants, {
    ...(maxSearchIlvl !== undefined ? { maxSearchIlvl } : {}),
    ...(baselineIlvl !== undefined ? { baselineIlvl } : {}),
    ...(maxBlockedMods !== undefined ? { maxBlockedMods } : {}),
    ...(leverName !== undefined ? { leverName } : {}),
    ...(omens !== undefined ? { omens } : {}),
  });

  return emitCommandOutput(ctx, { ...report }, formatSweetspotMarkdown(report));
}

async function handleCraftGroup(ctx: CliCommandContext): Promise<number> {
  const sub = ctx.subArgs[0];
  const rest = ctx.subArgs.slice(1);
  switch (sub) {
    case "inspect":
      return handleCraftInspect(ctx, rest);
    case "odds":
      return handleCraftOdds(ctx, rest);
    case "plan":
      return handleCraftPlan(ctx, rest);
    case "next":
      return handleCraftNext(ctx, rest);
    case "sweetspot":
      return handleCraftSweetspot(ctx, rest);
    case "buy-vs-craft":
      return runCraftBuyVsCraftCommand(ctx, rest);
    case "for-slot":
      return runCraftForSlotCommand(ctx, rest);
    default:
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        sub === undefined
          ? "Missing craft subcommand. Expected one of: inspect, odds, plan, next, sweetspot, buy-vs-craft, for-slot."
          : `Unknown craft subcommand '${sub}'. Expected one of: inspect, odds, plan, next, sweetspot, buy-vs-craft, for-slot.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
  }
}

export function registerCraftCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "craft",
    summary:
      "PoE2 0.5.5+ crafting inspector, odds, MDP planner, Buy-vs-Craft (#23), ilvl sweetspot, and craft for-slot M3 (#18).",
    usage: "<inspect|odds|plan|next|sweetspot|buy-vs-craft|for-slot> [options]",
    subcommands: [
      {
        name: "inspect",
        usage: "[--text <txt> | --file <path> | --clipboard | --base <Base> [--ilvl 82]]",
        summary:
          "Inspect trilingual item affixes, open slots, stale-base warnings, and 0.5.5+ legality.",
      },
      {
        name: "odds",
        usage:
          "--base <Base> [--ilvl 82] (--want <mod>... | --outcomes) [--lever <L>] [--omen <O>...]",
        summary:
          "Compute single-step currency + omen hit probabilities or full ModFamily breakdown.",
      },
      {
        name: "plan",
        usage:
          "--base <Base> [--ilvl 82] --want <mod>... [--base-cost 2] [--buy-price <P>] [--compare-market]",
        summary: "Solve optimal Bellman MDP crafting route with P50/P80/P95 replay & Buy-vs-Craft.",
      },
      {
        name: "next",
        usage:
          "(--text <txt> | --file <path> | --clipboard) --want <mod>... [--protect-existing] [--compare-market]",
        summary: "Evaluate optimal next step and stop-loss verdict on an in-progress item.",
      },
      {
        name: "sweetspot",
        usage: "--base <Base> --want <mod>... [--lever <L>] [--omen <O>...] [--max-ilvl 84]",
        summary: "Find optimal legal-low-ilvl window blocking high-ilvl dilution mods.",
      },
      {
        name: "buy-vs-craft",
        usage: "--base <Base> [--ilvl 82] --want <mod>... [--realm intl|tw|cn] [--base-cost <ex>]",
        summary: "Deterministic Buy-vs-Craft comparison against securable Trade2 quotes (#23).",
      },
      {
        name: "for-slot",
        usage:
          "--slot <S> --budget <ex> (--base <B> --want <mod>... | --candidates <json|@file>) [--target main]",
        summary: "Rank candidate crafting bundles for an equipment slot under budget (#18 M3).",
      },
    ],
    handler: handleCraftGroup,
  });
}
