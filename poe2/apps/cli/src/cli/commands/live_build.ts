// SPDX-License-Identifier: GPL-3.0-only
import { AppError } from "@pob4agents/core";

/** The daemon refused because the target slot has no build loaded (`requireLoadedSlot`). */
export function isNoBuildError(err: unknown): boolean {
  return (
    err instanceof AppError &&
    (String(err.code) === "POE2-NO-BUILD" || err.details?.hasLoadedBuild === false)
  );
}
