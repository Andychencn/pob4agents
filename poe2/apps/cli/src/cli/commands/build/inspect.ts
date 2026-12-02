// SPDX-License-Identifier: GPL-3.0-only
import fs from "node:fs";
import path from "node:path";
import {
  AppError,
  EXIT_CODES,
  isRecord,
  isUnknownArray,
  normalizePoe2EquipmentSlot,
  readNumberOr,
  readStringOr,
} from "@pob4agents/core";
import { callDaemon } from "../../../daemon/index.js";
import { parseIntFlag, parseSubFlags, resolveTargetSlot } from "../../args.js";
import { resolveCliInput } from "../../clipboard.js";
import { emitCommandOutput } from "../../output.js";
import type { CliCommandContext, CliCommandRegistry } from "../../types.js";

function resolveTarget(
  parsed: ReturnType<typeof parseSubFlags>,
  env: Readonly<NodeJS.ProcessEnv>,
): string {
  return resolveTargetSlot(parsed.strings.get("--target") ?? parsed.strings.get("--slot"), env);
}

export function formatSummaryMarkdown(res: Readonly<Record<string, unknown>>): string {
  const build = isRecord(res.build) ? res.build : {};
  const def = isRecord(res.defence) ? res.defence : {};
  const cls = readStringOr(build, "className", "Unknown");
  const asc = readStringOr(build, "ascendClassName", "");
  const lvl = readNumberOr(build, "level", 1);
  const dpsKey = readStringOr(res, "primaryDpsKey", "CombinedDPS");
  const dps = readNumberOr(res, "primaryDps", 0);
  const ehp = readNumberOr(res, "totalEhp", 0);
  const life = readNumberOr(res, "life", 0);
  const spirit = readNumberOr(res, "spirit", 0);
  const fRes = readNumberOr(def, "FireResist", 0);
  const cRes = readNumberOr(def, "ColdResist", 0);
  const lRes = readNumberOr(def, "LightningResist", 0);
  const chRes = readNumberOr(def, "ChaosResist", 0);

  const lines = [
    `### PoE2 Build Summary — ${cls}${asc ? ` (${asc})` : ""} Lv${lvl}`,
    `- ${dpsKey}: **${dps.toFixed(1)}** | TotalEHP: **${ehp.toFixed(1)}** | Life: **${life.toFixed(0)}** | Spirit: **${spirit.toFixed(0)}**`,
    `- Resists: Fire ${fRes}% / Cold ${cRes}% / Lightning ${lRes}% / Chaos ${chRes}%`,
  ];
  const warns: readonly unknown[] = isUnknownArray(res.warnings) ? res.warnings : [];
  for (const w of warns) {
    if (typeof w === "string" && w.length > 0) {
      lines.push(`- [warning] ${w}`);
    }
  }
  return lines.join("\n");
}

export function formatAuditMarkdown(res: Readonly<Record<string, unknown>>): string {
  const resAudit = isRecord(res.resistances) ? res.resistances : {};
  const policy = readStringOr(resAudit, "policy", "cap_plus_overcap_buffer_no_equalization");
  const findings: readonly unknown[] = isUnknownArray(res.findings) ? res.findings : [];
  const lines = [
    `### PoE2 Deep Audit | Resistance Policy: \`${policy}\` | Findings: ${findings.length}`,
  ];
  for (const item of findings.slice(0, 25)) {
    if (!isRecord(item)) continue;
    const sev = readStringOr(item, "severity", "info").toUpperCase();
    const cat = readStringOr(item, "category", "audit");
    const msg = readStringOr(item, "message", "");
    lines.push(`- [${sev} ${cat}] ${msg}`);
  }
  const quest = isRecord(res.questRewards) ? res.questRewards : null;
  if (quest !== null && isUnknownArray(quest.missedRewards) && quest.missedRewards.length > 0) {
    lines.push(`- Missed campaign quest rewards: ${quest.missedRewards.length}`);
  }
  const mana = isRecord(res.manaSustainability) ? res.manaSustainability : null;
  if (mana !== null && typeof mana.firstOomLevelDelta === "number") {
    lines.push(`- Mana OOM curve: first OOM at +${mana.firstOomLevelDelta} gem level(s)`);
  }
  return lines.join("\n");
}

async function handleSummaryCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(ctx.subArgs, { strings: ["--target", "--slot"] }, "summary");
  const target = resolveTarget(parsed, ctx.env);
  const res = await callDaemon(
    "summary",
    { target },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  );
  return emitCommandOutput(ctx, res, formatSummaryMarkdown(res));
}

async function handleAuditCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(
    ctx.subArgs,
    { strings: ["--target", "--slot", "--overcap", "--chaos-floor"] },
    "audit",
  );
  const target = resolveTarget(parsed, ctx.env);
  const overcap = parseIntFlag(parsed.strings.get("--overcap"), "--overcap", {
    min: 0,
    max: 100,
    fallback: 15,
  });
  const chaosFloor = parseIntFlag(parsed.strings.get("--chaos-floor"), "--chaos-floor", {
    min: -60,
    max: 90,
    fallback: 0,
  });
  const res = await callDaemon(
    "audit",
    { target, overcap, chaos_floor: chaosFloor },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  );
  return emitCommandOutput(ctx, res, formatAuditMarkdown(res));
}

async function handleDiagnoseCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(
    ctx.subArgs,
    {
      booleans: ["--clipboard", "--node-power"],
      strings: ["--target", "--slot", "--overcap", "--chaos-floor", "--file"],
    },
    "diagnose",
  );
  if (parsed.positionals.length > 1) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `diagnose accepts at most one optional <source> argument (got ${parsed.positionals.length}).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const target = resolveTarget(parsed, ctx.env);
  const overcap = parseIntFlag(parsed.strings.get("--overcap"), "--overcap", {
    min: 0,
    max: 100,
    fallback: 15,
  });
  const chaosFloor = parseIntFlag(parsed.strings.get("--chaos-floor"), "--chaos-floor", {
    min: -60,
    max: 90,
    fallback: 0,
  });
  const includeNodePower = parsed.booleans.get("--node-power") === true;

  const useClipboard = parsed.booleans.get("--clipboard") === true;
  const fileFlag = parsed.strings.get("--file");
  const inlinePos = parsed.positionals[0];

  const rpcParams: Record<string, unknown> = {
    target,
    overcap,
    chaos_floor: chaosFloor,
    node_power: includeNodePower,
  };

  if (useClipboard || fileFlag !== undefined || inlinePos !== undefined) {
    const resolvedInput = resolveCliInput({
      inline: inlinePos,
      filePath: fileFlag,
      useClipboard,
      cwd: ctx.cwd,
      io: ctx.io,
      platform: ctx.options.platform,
      clipboardRunner: ctx.options.clipboardRunner,
    });
    const isJsonFile =
      !resolvedInput.fromClipboard &&
      resolvedInput.sourceLabel.toLowerCase().endsWith(".json") &&
      fs.existsSync(resolvedInput.sourceLabel);
    rpcParams.source = isJsonFile ? resolvedInput.sourceLabel : resolvedInput.content;
    rpcParams.sourceLabel =
      resolvedInput.sourceLabel !== "inline" &&
      resolvedInput.sourceLabel !== "stdin" &&
      !resolvedInput.fromClipboard
        ? path.basename(resolvedInput.sourceLabel)
        : resolvedInput.sourceLabel;
  }

  const res = await callDaemon("diagnose", rpcParams, {
    runtimeDir: ctx.runtimeDir,
    env: ctx.env,
    platform: ctx.options.platform,
  });
  const summaryRec = isRecord(res.summary) ? res.summary : {};
  const auditRec = isRecord(res.audit) ? res.audit : {};
  const md = `${formatSummaryMarkdown(summaryRec)}\n\n${formatAuditMarkdown(auditRec)}`;
  return emitCommandOutput(ctx, res, md);
}

async function handleItemsCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(
    ctx.subArgs,
    {
      booleans: ["--include-raw"],
      strings: ["--slot", "--target"],
    },
    "items",
  );
  const rawSlot = parsed.strings.get("--slot");
  const canonSlot =
    rawSlot !== undefined && rawSlot.trim().length > 0
      ? normalizePoe2EquipmentSlot(rawSlot, { command: "items" })
      : undefined;
  const target = resolveTargetSlot(parsed.strings.get("--target"), ctx.env);
  const res = await callDaemon(
    "items",
    {
      target,
      ...(canonSlot !== undefined ? { slot: canonSlot } : {}),
      include_raw: parsed.booleans.get("--include-raw") === true,
    },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  );
  const items: readonly unknown[] = isUnknownArray(res.items) ? res.items : [];
  const lines = [`### Equipped PoE2 Items (slot=${canonSlot ?? "all"}, count=${items.length})`];
  for (const it of items.slice(0, 30)) {
    if (!isRecord(it)) continue;
    lines.push(
      `- #${String(it.id ?? "?")} ${readStringOr(it, "name", readStringOr(it, "baseName", "Item"))}`,
    );
  }
  return emitCommandOutput(ctx, res, lines.join("\n"));
}

async function handleSkillsCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(ctx.subArgs, { strings: ["--target", "--slot"] }, "skills");
  const target = resolveTarget(parsed, ctx.env);
  const res = await callDaemon(
    "skills",
    { target },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  );
  const groups: readonly unknown[] = isUnknownArray(res.groups) ? res.groups : [];
  const mainIdx = readNumberOr(res, "mainSocketGroup", 1);
  const lines = [`### PoE2 Skill Groups (main=#${mainIdx}, total=${groups.length})`];
  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i];
    if (!isRecord(g)) continue;
    const marker = i + 1 === mainIdx ? "*" : " ";
    lines.push(
      `- [${marker}#${i + 1}] ${readStringOr(g, "label", "Skill Group")} (enabled=${String(g.enabled ?? true)})`,
    );
  }
  return emitCommandOutput(ctx, res, lines.join("\n"));
}

async function handleConfigCommand(ctx: CliCommandContext): Promise<number> {
  const parsed = parseSubFlags(ctx.subArgs, { strings: ["--target", "--slot"] }, "config");
  const target = resolveTarget(parsed, ctx.env);
  const res = await callDaemon(
    "config_list",
    { target },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  );
  const inputs = isRecord(res.inputs) ? res.inputs : {};
  const customMods = readStringOr(res, "customMods");
  const lines = [
    `### PoB2 Configuration (inputs=${Object.keys(inputs).length})`,
    ...(customMods.length > 0 ? [`- Custom Mods:\n${customMods}`] : ["- Custom Mods: (none)"]),
  ];
  return emitCommandOutput(ctx, res, lines.join("\n"));
}

export function registerInspectCommands(registry: CliCommandRegistry): void {
  registry.register({
    name: "summary",
    summary: "Show PoE2 build headline summary (DPS, EHP, Life, Spirit, Resists, version stamp).",
    usage: "[--target main|compare]",
    handler: handleSummaryCommand,
  });

  registry.register({
    name: "diagnose",
    summary:
      "One-shot PoE2 build diagnosis (optional <source>/--clipboard load + summary + deep audit + notes).",
    usage:
      "[<source>] [--clipboard] [--target main|compare] [--overcap 15] [--chaos-floor 0] [--node-power]",
    handler: handleDiagnoseCommand,
  });

  registry.register({
    name: "audit",
    summary:
      "Run PoE2 deep audit (4-dim dehydration, L2 unparsed mods, QuestRewards, Lineage conflicts, OOM curve, Vaal limbs).",
    usage: "[--target main|compare] [--overcap 15] [--chaos-floor 0]",
    handler: handleAuditCommand,
  });

  registry.register({
    name: "items",
    summary: "Inspect equipped PoE2 items and slots.",
    usage: "[--slot <slot>] [--include-raw] [--target main|compare]",
    handler: handleItemsCommand,
  });

  registry.register({
    name: "skills",
    summary: "Inspect PoE2 skill groups, gems, and weapon-set bindings.",
    usage: "[--target main|compare]",
    handler: handleSkillsCommand,
  });

  registry.register({
    name: "config",
    summary: "Inspect PoB2 Configuration toggles and custom modifiers.",
    usage: "[--target main|compare]",
    handler: handleConfigCommand,
  });
}
