// SPDX-License-Identifier: GPL-3.0-only
import { AppError, isRecord, isUnknownArray, readNumberOr, readStringOr } from "@pob4agents/core";
import type { DaemonRpcParams } from "@pob4agents/schema";
import { callDaemon, readDaemonState, readSlotRecoveryFile } from "../../../daemon/index.js";
import type { CliCommandContext } from "../../types.js";
import { isNoBuildError } from "../live_build.js";

export function formatParetoMarkdown(data: Readonly<Record<string, unknown>>): string {
  const mode = readStringOr(data, "evalMode", "offline_heuristic");
  const kind = readStringOr(data, "kind", "rune");
  const metric = readStringOr(data, "metric", "CombinedDPS");
  const evaluated = readNumberOr(data, "evaluatedCount", 0);
  const slot = readStringOr(data, "slot");
  const lines = [
    `### PoE2 Pareto Ranking (${kind} | mode=${mode}${slot ? ` | slot=${slot}` : ""} | metric=${metric} | evaluated=${evaluated})`,
  ];
  const lockedSockets: readonly unknown[] = isUnknownArray(data.lockedSockets)
    ? data.lockedSockets
    : [];
  if (lockedSockets.length > 0) {
    const lockedNames = lockedSockets.filter((s): s is string => typeof s === "string");
    const replaceable =
      typeof data.replaceableSocketCount === "number" ? data.replaceableSocketCount : 0;
    lines.push(
      `- [Socket Bound] Locked (${lockedNames.length}, isSocketBound — cannot overwrite): ${lockedNames.join(", ")} | Replaceable sockets: ${replaceable}`,
    );
  }
  const bis = isRecord(data.bisAnchor) ? data.bisAnchor : null;
  if (bis !== null) {
    lines.push(
      `- [BiS Anchor] ${readStringOr(bis, "name")} (${readStringOr(bis, "zhCn")}) | gain=${readNumberOr(bis, "gain").toFixed(2)} | cost=${readNumberOr(bis, "costEx").toFixed(1)} Ex`,
    );
  }
  const champ = isRecord(data.budgetChampion) ? data.budgetChampion : null;
  if (champ !== null) {
    lines.push(
      `- [Budget Pareto] ${readStringOr(champ, "name")} (${readStringOr(champ, "zhCn")}) | ${readNumberOr(champ, "pctOfBis").toFixed(1)}% BiS | cost=${readNumberOr(champ, "costEx").toFixed(1)} Ex`,
    );
  }
  const frontier: readonly unknown[] = isUnknownArray(data.paretoFrontier)
    ? data.paretoFrontier
    : [];
  for (const row of frontier.slice(0, 12)) {
    if (!isRecord(row)) continue;
    lines.push(
      `- ${readStringOr(row, "name")}: gain=${readNumberOr(row, "gain").toFixed(2)} (${readNumberOr(row, "pctOfBis").toFixed(1)}% BiS), cost=${readNumberOr(row, "costEx").toFixed(1)} Ex`,
    );
  }
  const warnings: readonly unknown[] = isUnknownArray(data.warnings) ? data.warnings : [];
  for (const w of warnings) {
    if (typeof w === "string" && w.length > 0) {
      lines.push(`- [warning] ${w}`);
    }
  }
  return lines.join("\n");
}

export async function tryLiveRuneInstillRpc<A extends "rune_rank" | "rank_instill">(
  ctx: CliCommandContext,
  action: A,
  params: DaemonRpcParams<A>,
  opts: {
    readonly target: string;
    readonly propagateNoBuild?: boolean;
    readonly allowAutoStart?: boolean;
  },
): Promise<{ readonly data: Record<string, unknown> | null; readonly note: string | null }> {
  if (ctx.flags.offline) {
    return {
      data: null,
      note: "[live-eval-degraded] Offline mode enabled; fell back to offline heuristic ranking.",
    };
  }
  const hasState = readDaemonState(ctx.runtimeDir) !== null;
  const recovery = readSlotRecoveryFile(ctx.runtimeDir);
  const hasRecoverableTarget = Object.hasOwn(recovery, opts.target);
  const shouldAutoStart = opts.allowAutoStart === true || hasRecoverableTarget;
  if (!hasState && !shouldAutoStart) {
    return {
      data: null,
      note: "[live-eval-degraded] No running PoB2 daemon found; fell back to offline heuristic ranking.",
    };
  }
  try {
    const data = await callDaemon(action, params, {
      runtimeDir: ctx.runtimeDir,
      env: ctx.env,
      platform: ctx.options.platform,
      autoStart: shouldAutoStart,
      timeoutMs: 90_000,
    });
    return { data, note: null };
  } catch (err) {
    if (err instanceof AppError && err.category === "CrossGameBlock") {
      throw err;
    }
    if (opts.propagateNoBuild === true && isNoBuildError(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    return {
      data: null,
      note: `[live-eval-degraded] Live daemon slot unavailable (${msg}); fell back to offline heuristic ranking.`,
    };
  }
}
