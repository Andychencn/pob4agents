// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import { AppError, EXIT_CODES } from "@pob4agents/core";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import { callDaemon } from "../../daemon/index.js";
import { parseSubFlags, resolveTargetSlot } from "../args.js";
import { resolveCliInput } from "../clipboard.js";
import { emitCommandOutput } from "../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStr(obj: Readonly<Record<string, unknown>>, key: string, fallback = ""): string {
  const val = obj[key];
  return typeof val === "string" ? val : fallback;
}

function readNum(obj: Readonly<Record<string, unknown>>, key: string, fallback = 0): number {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function formatCompareMarkdown(res: Readonly<Record<string, unknown>>): string {
  const main = isRecord(res.main) ? res.main : {};
  const ref = isRecord(res.ref) ? res.ref : {};
  const gap = isRecord(res.gap) ? res.gap : {};
  const dims = Array.isArray(res.dimensions) ? res.dimensions : [];
  const lines = [
    `### PoE2 5-Dimension Compare Report (vs \`${readStr(res, "reference", "ref")}\`)`,
    `- Main: ${readStr(main, "className", "?")} Lv${readNum(main, "level", 1)} | DPS=${readNum(main, "primaryDps", 0).toFixed(1)} | EHP=${readNum(main, "totalEhp", 0).toFixed(1)}`,
    `- Ref:  ${readStr(ref, "className", "?")} Lv${readNum(ref, "level", 1)} | DPS=${readNum(ref, "primaryDps", 0).toFixed(1)} | EHP=${readNum(ref, "totalEhp", 0).toFixed(1)}`,
    `- Gap:  dDPS ${readNum(gap, "deltaDpsPct", 0) >= 0 ? "+" : ""}${readNum(gap, "deltaDpsPct", 0).toFixed(1)}% | dEHP ${readNum(gap, "deltaEhpPct", 0) >= 0 ? "+" : ""}${readNum(gap, "deltaEhpPct", 0).toFixed(1)}% | Top bottleneck: \`${readStr(res, "topBottleneck", "none")}\``,
    "",
    "| Rank | Dimension | dDPS % | dEHP % | Impact |",
    "|---:|---|---:|---:|---:|",
  ];
  for (const row of dims) {
    if (!isRecord(row)) continue;
    lines.push(
      `| ${readNum(row, "rank", 0)} | ${readStr(row, "label", readStr(row, "dimension", ""))} | ${readNum(row, "deltaDpsPct", 0).toFixed(1)}% | ${readNum(row, "deltaEhpPct", 0).toFixed(1)}% | ${readNum(row, "impactScore", 0).toFixed(1)} |`,
    );
  }
  const treeDiff = isRecord(res.treeDiff) ? res.treeDiff : null;
  if (treeDiff !== null) {
    lines.push(
      `\n- Tree diff: +${readNum(treeDiff, "addedCount", 0)} / -${readNum(treeDiff, "removedCount", 0)} nodes | Gold respec: ${readNum(treeDiff, "goldRespecTotal", 0)}`,
    );
  }
  return lines.join("\n");
}

function formatDiffMarkdown(res: Readonly<Record<string, unknown>>): string {
  const before = isRecord(res.before) ? res.before : {};
  const after = isRecord(res.after) ? res.after : {};
  const treeDiff = isRecord(res.treeDiff) ? res.treeDiff : {};
  const lines = [
    `### PoE2 Build Diff (target=\`${readStr(res, "targetSource", "other")}\`)`,
    `- Primary DPS (${readStr(before, "primaryDpsKey", "CombinedDPS")}): ${String(before.primaryDps ?? 0)} -> ${String(after.primaryDps ?? 0)}`,
    `- TotalEHP: ${String(before.totalEhp ?? 0)} -> ${String(after.totalEhp ?? 0)} | Life: ${String(before.life ?? 0)} -> ${String(after.life ?? 0)} | Spirit: ${String(before.spirit ?? 0)} -> ${String(after.spirit ?? 0)}`,
    `- Passive Tree: +${readNum(treeDiff, "addedCount", 0)} / -${readNum(treeDiff, "removedCount", 0)} nodes | Gold respec: ${readNum(treeDiff, "goldRespecTotal", 0)}`,
  ];
  return lines.join("\n");
}

function resolveOptionalBuildSourceArg(
  ctx: CliCommandContext,
  inline: string | undefined,
  fileFlag: string | undefined,
  useClipboard: boolean,
): string | undefined {
  if (!useClipboard && fileFlag === undefined && inline === undefined) {
    return undefined;
  }
  const resolved = resolveCliInput({
    inline,
    filePath: fileFlag,
    useClipboard,
    cwd: ctx.cwd,
    io: ctx.io,
    platform: ctx.options.platform,
    clipboardRunner: ctx.options.clipboardRunner,
  });
  const isJsonFile =
    !resolved.fromClipboard &&
    resolved.sourceLabel.toLowerCase().endsWith(".json") &&
    fs.existsSync(resolved.sourceLabel);
  return isJsonFile ? resolved.sourceLabel : resolved.content;
}

async function handleCompareCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(
    ctx.subArgs,
    {
      booleans: ["--clipboard"],
      strings: ["--target", "--slot", "--ref-target", "--file"],
    },
    "compare",
  );
  if (parsed.positionals.length > 2) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `compare accepts at most two positional arguments (got ${parsed.positionals.length}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  let mainSlot = resolveTargetSlot(
    parsed.strings.get("--target") ?? parsed.strings.get("--slot"),
    ctx.env,
  );
  let refTargetRaw = parsed.strings.get("--ref-target");
  let refInline = parsed.positionals[0];
  const extraPos = parsed.positionals[1];
  const fileFlag = parsed.strings.get("--file");
  const useClipboard = parsed.booleans.get("--clipboard") === true;

  if (extraPos !== undefined && refInline !== undefined) {
    mainSlot = normalizeSlotName(refInline);
    if (
      extraPos.includes("://") ||
      extraPos.trim().startsWith("<") ||
      extraPos.startsWith("@") ||
      fs.existsSync(extraPos)
    ) {
      refInline = extraPos;
    } else {
      refInline = undefined;
      refTargetRaw = extraPos;
    }
  }

  const refSource = resolveOptionalBuildSourceArg(ctx, refInline, fileFlag, useClipboard);
  const rpcParams: Record<string, unknown> = { target: mainSlot };
  if (refSource !== undefined) {
    rpcParams.ref_source = refSource;
  } else {
    const normRef = normalizeSlotName(refTargetRaw ?? (mainSlot === "main" ? "compare" : "main"));
    if (normRef === mainSlot) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Cannot compare build slot '${mainSlot}' against itself.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    rpcParams.ref_target = normRef;
  }

  const res = await callDaemon("compare", rpcParams, {
    runtimeDir: ctx.runtimeDir,
    env: ctx.env,
    platform: ctx.options.platform,
    timeoutMs: 120_000,
  });
  return emitCommandOutput(ctx, res, formatCompareMarkdown(res));
}

async function handleDiffCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(
    ctx.subArgs,
    {
      booleans: ["--clipboard"],
      strings: ["--target", "--slot", "--file"],
    },
    "diff",
  );
  if (parsed.positionals.length > 1) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `diff accepts at most one <other-source> argument (got ${parsed.positionals.length}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const target = resolveTargetSlot(
    parsed.strings.get("--target") ?? parsed.strings.get("--slot"),
    ctx.env,
  );
  const source = resolveOptionalBuildSourceArg(
    ctx,
    parsed.positionals[0],
    parsed.strings.get("--file"),
    parsed.booleans.get("--clipboard") === true,
  );
  if (source === undefined) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "diff requires <other-source>, --file <path>, or --clipboard.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const res = await callDaemon(
    "diff",
    { target, source },
    {
      runtimeDir: ctx.runtimeDir,
      env: ctx.env,
      platform: ctx.options.platform,
      timeoutMs: 120_000,
    },
  );
  return emitCommandOutput(ctx, res, formatDiffMarkdown(res));
}

export function registerCompareDiffCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "compare",
    summary: "5-dimension Compare Power Report (Items/Tree/Main Skill/Supports/Config) + treeDiff.",
    usage: "[<other-source>] [--ref-target <slot>] [--target main|compare] [--clipboard]",
    handler: handleCompareCommand,
  });

  registry.register({
    name: "diff",
    summary:
      "Diff the active PoE2 build slot against another build (stats + passive/WS1-WS2/gold respec).",
    usage: "<other-source> [--target main|compare] [--clipboard]",
    handler: handleDiffCommand,
  });
}
