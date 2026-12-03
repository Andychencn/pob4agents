// SPDX-License-Identifier: GPL-3.0-only
import { AppError, readStringOr } from "@pob4agents/core";
import { callDaemon, readDaemonState } from "../../daemon/index.js";
import type { CliCommandContext } from "../types.js";

/** The daemon refused because the target slot has no build loaded (`requireLoadedSlot`). */
export function isNoBuildError(err: unknown): boolean {
  return (
    err instanceof AppError &&
    (String(err.code) === "POE2-NO-BUILD" || err.details?.hasLoadedBuild === false)
  );
}

/**
 * Query a running daemon slot's red-text gate (rehydrating/refreshing and recording
 * `--red-text-ack` if passed) without ever auto-starting a stopped daemon.
 */
export async function fetchLiveSlotRedTextGateWarning(
  ctx: CliCommandContext,
  target: string,
): Promise<string | null> {
  if (readDaemonState(ctx.runtimeDir) === null) {
    return null;
  }
  try {
    const res = await callDaemon(
      "slot_red_text_gate",
      {
        target,
        ...(ctx.flags.redTextAck !== undefined ? { red_text_ack: ctx.flags.redTextAck } : {}),
      },
      {
        runtimeDir: ctx.runtimeDir,
        env: ctx.env,
        platform: ctx.options.platform,
        autoStart: false,
        timeoutMs: 15_000,
      },
    );
    const warning = readStringOr(res, "warning").trim();
    return warning.length > 0 ? warning : null;
  } catch {
    return null;
  }
}
