// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import {
  buildOfflineSpiritPackOptions,
  type FixGapsReport,
  type SpiritKnapsackPlan,
  type StatSnapshot,
  solveFixGaps,
  solveSpiritPlan,
  spiritDeficit,
} from "@pob4agents/solvers";
import { callDaemon } from "../../daemon/index.js";
import { parseIntFlag, parseSubFlags } from "../args.js";
import { loadRuneInstillCatalog, parseJsonOrFile } from "../data_loader.js";
import { emitCommandOutput } from "../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../types.js";
import { extractOfflineFixGapsFromXml, loadOfflineBuildInput } from "./rebalance_xml.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickNum(
  root: Readonly<Record<string, unknown>>,
  nested: Readonly<Record<string, unknown>> | undefined,
  keys: readonly string[],
  fallback: number,
): number {
  for (const key of keys) {
    const a = root[key];
    if (typeof a === "number" && Number.isFinite(a)) {
      return a;
    }
    if (nested !== undefined) {
      const b = nested[key];
      if (typeof b === "number" && Number.isFinite(b)) {
        return b;
      }
    }
  }
  return fallback;
}

function statSnapshotFromBuildSummary(raw: unknown): StatSnapshot {
  if (!isRecord(raw)) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Build summary JSON must be an object.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  const build = isRecord(raw.build) ? raw.build : undefined;
  const def = isRecord(raw.defence) ? raw.defence : undefined;
  const off = isRecord(raw.offence) ? raw.offence : undefined;

  const fireMax = pickNum(raw, def, ["fireMax", "FireResistMax"], 75);
  const coldMax = pickNum(raw, def, ["coldMax", "ColdResistMax"], 75);
  const lightningMax = pickNum(raw, def, ["lightningMax", "LightningResistMax"], 75);
  const chaosMax = pickNum(raw, def, ["chaosMax", "ChaosResistMax"], 75);

  const fireRes = pickNum(raw, def, ["fireTotal", "FireResist"], 75);
  const fireOvercap = pickNum(raw, def, ["FireOvercap"], 0);
  const coldRes = pickNum(raw, def, ["coldTotal", "ColdResist"], 75);
  const coldOvercap = pickNum(raw, def, ["ColdOvercap"], 0);
  const lightRes = pickNum(raw, def, ["lightningTotal", "LightningResist"], 75);
  const lightOvercap = pickNum(raw, def, ["LightningOvercap"], 0);

  const fireTotal = raw.fireTotal !== undefined ? fireRes : fireRes + Math.max(0, fireOvercap);
  const coldTotal = raw.coldTotal !== undefined ? coldRes : coldRes + Math.max(0, coldOvercap);
  const lightningTotal =
    raw.lightningTotal !== undefined ? lightRes : lightRes + Math.max(0, lightOvercap);
  const chaosTotal = pickNum(raw, def, ["chaosTotal", "ChaosResist"], 0);

  const spiritTotal = pickNum(raw, def, ["spiritTotal", "Spirit", "spirit"], 100);
  const spiritReserved = pickNum(raw, def, ["spiritReserved", "SpiritReserved"], 0);
  const spiritUnreserved = pickNum(
    raw,
    def,
    ["spiritUnreserved", "SpiritUnreserved"],
    spiritTotal - spiritReserved,
  );

  const level = pickNum(raw, build, ["level"], 90);
  const ascendancy =
    (typeof raw.ascendancy === "string"
      ? raw.ascendancy
      : typeof build?.ascendClassName === "string"
        ? build.ascendClassName
        : "") ?? "";

  return {
    level,
    ascendancy,
    strVal: pickNum(raw, def, ["strVal", "Str"], 100),
    reqStr: pickNum(raw, def, ["reqStr", "ReqStr"], 0),
    dexVal: pickNum(raw, def, ["dexVal", "Dex"], 100),
    reqDex: pickNum(raw, def, ["reqDex", "ReqDex"], 0),
    intVal: pickNum(raw, def, ["intVal", "Int"], 100),
    reqInt: pickNum(raw, def, ["reqInt", "ReqInt"], 0),
    fireTotal,
    fireMax,
    coldTotal,
    coldMax,
    lightningTotal,
    lightningMax,
    chaosTotal,
    chaosMax,
    spiritTotal,
    spiritReserved,
    spiritUnreserved,
    combinedDps: pickNum(raw, off, ["combinedDps", "primaryDps", "CombinedDPS"], 0),
    totalEhp: pickNum(raw, def, ["totalEhp", "TotalEHP"], 0),
    giantsBlood: raw.giantsBlood === true,
    ws2ReqStr: pickNum(raw, def, ["ws2ReqStr"], 0),
    ws2ReqDex: pickNum(raw, def, ["ws2ReqDex"], 0),
    ws2ReqInt: pickNum(raw, def, ["ws2ReqInt"], 0),
    ws2StrVal: typeof raw.ws2StrVal === "number" ? raw.ws2StrVal : null,
    ws2DexVal: typeof raw.ws2DexVal === "number" ? raw.ws2DexVal : null,
    ws2IntVal: typeof raw.ws2IntVal === "number" ? raw.ws2IntVal : null,
  };
}

function formatFixGapsMarkdown(rep: FixGapsReport): string {
  const after = rep.afterEstimated;
  const lines = [
    `### PoE2 5-Stage Fix-Gaps | Policy=\`${rep.policy}\` | HardFloorsMet=${rep.allHardFloorsMet}`,
    `- Cost: ${rep.totalGoldCost} Gold + ${rep.totalExCost.toFixed(2)} Ex | OvercapTarget=+${rep.overcapTarget}% | ChaosTarget=${rep.chaosTarget}%`,
    `- After Res: Fire ${after.fireTotal}/${after.fireMax}, Cold ${after.coldTotal}/${after.coldMax}, Lightning ${after.lightningTotal}/${after.lightningMax}, Chaos ${after.chaosTotal}`,
    `- After Attrs: Str ${after.strVal}/${after.reqStr}, Dex ${after.dexVal}/${after.reqDex}, Int ${after.intVal}/${after.reqInt}`,
    `- Stage 5 Fallback Needed: ${rep.stage5.needed} (${rep.stage5.reason})`,
  ];
  return lines.join("\n");
}

function formatSpiritMarkdown(plan: SpiritKnapsackPlan): string {
  const lines = [
    `### PoE2 Spirit Knapsack (${plan.mode}) | target=${plan.targetSpirit} | achieved=${plan.achievedSpirit} | remaining=${plan.remainingDeficit}`,
  ];
  for (const item of plan.selected) {
    lines.push(
      `- ${item.label} (dDPS=${item.deltaDps >= 0 ? "+" : ""}${item.deltaDps.toFixed(1)}, dEHP=${item.deltaEhp >= 0 ? "+" : ""}${item.deltaEhp.toFixed(1)})`,
    );
  }
  return lines.join("\n");
}

async function handleFixGapsCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(
    ctx.subArgs,
    {
      booleans: ["--apply"],
      strings: ["--build", "--build-summary", "--target", "--overcap", "--chaos-target"],
    },
    "fix-gaps",
  );

  const overcapTarget =
    parseIntFlag(parsed.strings.get("--overcap"), "--overcap", {
      min: 0,
      max: 100,
      fallback: 20,
    }) ?? 20;
  const chaosTarget =
    parseIntFlag(parsed.strings.get("--chaos-target"), "--chaos-target", {
      min: -60,
      max: 90,
      fallback: 0,
    }) ?? 0;
  const applyFlag = parsed.booleans.get("--apply") === true;
  const buildFlagRaw = parsed.strings.get("--build");
  const buildSummaryRaw = parsed.strings.get("--build-summary");

  if (buildFlagRaw !== undefined && buildSummaryRaw !== undefined) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Use either --build or --build-summary, not both.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  if (buildFlagRaw !== undefined) {
    if (applyFlag) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "`--apply` commits edits to the running daemon slot and cannot be combined with offline `--build`.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const loaded = loadOfflineBuildInput(buildFlagRaw, ctx.cwd);
    const catalog = loadRuneInstillCatalog({
      assetsDir: ctx.options.assetsDir,
      cwd: ctx.cwd,
      env: ctx.env,
    });
    if (loaded.kind === "json") {
      const rawDoc: unknown = JSON.parse(loaded.rawText);
      const snap = statSnapshotFromBuildSummary(rawDoc);
      const report = solveFixGaps({
        current: snap,
        bareNet: snap,
        slots: [],
        attrNodes: [],
        catalog,
        overcapTarget,
        chaosTarget,
      });
      return emitCommandOutput(
        ctx,
        { ...report, evalMode: "offline_summary", sourceLabel: loaded.sourceLabel, applied: false },
        formatFixGapsMarkdown(report),
      );
    }
    const extracted = extractOfflineFixGapsFromXml(loaded.rawText, catalog);
    const report = solveFixGaps({
      current: extracted.snap,
      bareNet: extracted.snap,
      slots: extracted.slots,
      attrNodes: [],
      catalog,
      overcapTarget,
      chaosTarget,
    });
    const warnings = extracted.warning !== null ? [extracted.warning] : [];
    return emitCommandOutput(
      ctx,
      {
        ...report,
        evalMode: "offline_xml",
        baselineSource: extracted.baselineSource,
        sourceLabel: loaded.sourceLabel,
        equippedSlotCount: extracted.slots.length,
        ...(warnings.length > 0 ? { warnings } : {}),
        applied: false,
      },
      formatFixGapsMarkdown(report),
    );
  }

  if (buildSummaryRaw !== undefined) {
    if (applyFlag) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "`--apply` commits edits to the running daemon slot and cannot be combined with offline `--build-summary`.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const rawDoc = parseJsonOrFile(buildSummaryRaw, ctx.cwd);
    const snap = statSnapshotFromBuildSummary(rawDoc);
    const catalog = loadRuneInstillCatalog({
      assetsDir: ctx.options.assetsDir,
      cwd: ctx.cwd,
      env: ctx.env,
    });
    const report = solveFixGaps({
      current: snap,
      bareNet: snap,
      slots: [],
      attrNodes: [],
      catalog,
      overcapTarget,
      chaosTarget,
    });
    return emitCommandOutput(
      ctx,
      { ...report, evalMode: "offline_summary", applied: false },
      formatFixGapsMarkdown(report),
    );
  }

  const target = normalizeSlotName(parsed.strings.get("--target"));
  const res = await callDaemon(
    "fix_gaps",
    { target, overcap: overcapTarget, chaos_target: chaosTarget, apply: applyFlag },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  );
  const policy =
    typeof res.policy === "string" ? res.policy : "cap_plus_overcap_buffer_no_equalization";
  const met = res.allHardFloorsMet === true;
  const md = `### PoE2 5-Stage Fix-Gaps (slot=\`${target}\`) | Policy=\`${policy}\` | HardFloorsMet=${met}`;
  return emitCommandOutput(ctx, res, md);
}

async function handleSpiritCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(
    ctx.subArgs,
    {
      booleans: ["--apply"],
      strings: ["--budget", "--build-summary", "--target", "--metric"],
    },
    "spirit",
  );

  const budget = parseIntFlag(parsed.strings.get("--budget"), "--budget", { min: 1, max: 10_000 });
  const metric = parsed.strings.get("--metric") ?? "CombinedDPS";
  const applyFlag = parsed.booleans.get("--apply") === true;
  const buildSummaryRaw = parsed.strings.get("--build-summary");

  if (budget !== undefined) {
    if (applyFlag) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "`--apply` cannot be combined with offline `--budget` forward packing.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const catalog = loadRuneInstillCatalog({
      assetsDir: ctx.options.assetsDir,
      cwd: ctx.cwd,
      env: ctx.env,
    });
    const options = buildOfflineSpiritPackOptions(catalog.spiritSupports, metric);
    const plan = solveSpiritPlan({
      mode: "pack",
      targetSpirit: budget,
      options,
    });
    return emitCommandOutput(
      ctx,
      { ...plan, evalMode: "catalog_knapsack", applied: false },
      formatSpiritMarkdown(plan),
    );
  }

  if (buildSummaryRaw !== undefined) {
    if (applyFlag) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "`--apply` cannot be combined with offline `--build-summary`.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    const rawDoc = parseJsonOrFile(buildSummaryRaw, ctx.cwd);
    const snap = statSnapshotFromBuildSummary(rawDoc);
    const catalog = loadRuneInstillCatalog({
      assetsDir: ctx.options.assetsDir,
      cwd: ctx.cwd,
      env: ctx.env,
    });
    const deficit = spiritDeficit(snap);
    const options = buildOfflineSpiritPackOptions(catalog.spiritSupports, metric);
    const plan = solveSpiritPlan({
      mode: deficit > 0 ? "rescue" : "pack",
      targetSpirit: deficit > 0 ? deficit : Math.max(0, Math.floor(snap.spiritTotal)),
      options,
    });
    return emitCommandOutput(
      ctx,
      { ...plan, evalMode: "offline_summary", applied: false },
      formatSpiritMarkdown(plan),
    );
  }

  const target = normalizeSlotName(parsed.strings.get("--target"));
  const res = await callDaemon(
    "spirit",
    { target, metric, apply: applyFlag },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  );
  const mode = typeof res.mode === "string" ? res.mode : "pack";
  const targetSp = typeof res.targetSpirit === "number" ? res.targetSpirit : 0;
  const achievedSp = typeof res.achievedSpirit === "number" ? res.achievedSpirit : 0;
  const md = `### PoE2 Spirit Knapsack (slot=\`${target}\`, mode=${mode}) | target=${targetSp} | achieved=${achievedSp}`;
  return emitCommandOutput(ctx, res, md);
}

export function registerRebalanceCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "fix-gaps",
    summary:
      "5-stage zero-buy PoE2 attribute & resistance cap+overcap gap solver (never equalizes resists).",
    usage:
      "[--build <xml|json>] [--build-summary <path|json>] [--target <slot>] [--overcap 20] [--chaos-target 0] [--apply]",
    handler: handleFixGapsCommand,
  });

  registry.register({
    name: "spirit",
    summary:
      "PoE2 discrete Spirit knapsack solver (offline --budget packing, --build-summary, or daemon slot).",
    usage:
      "[--budget <N>] [--build-summary <path|json>] [--target <slot>] [--metric CombinedDPS|TotalEHP] [--apply]",
    handler: handleSpiritCommand,
  });
}
