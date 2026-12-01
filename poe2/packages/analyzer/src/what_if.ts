// SPDX-License-Identifier: GPL-3.0-only
import { type BridgeTransport, GAME_ID } from "@pob4agents/core";
import {
  DERIVED_CACHE_STAT_KEYS,
  type DigestDiff,
  type HeadlineDigest,
  isRecord,
  withCowSnapshot,
} from "@pob4agents/lua-bridge";
import type { WhatIfMetricDelta, WhatIfOpResult } from "@pob4agents/schema";
import { attachVersionStamp, type VersionStampMeta } from "./version_stamp.js";
import { applySingleMutationSpec } from "./what_if_ops.js";
import { normalizeWhatIfSpec, type WhatIfMutationSpec } from "./what_if_spec.js";
import {
  type AnalyzerWorker,
  ensureAnalyzerWorker,
  makeNoOpError,
  readStringOr,
  resolveWorkerPobVersion,
  roundTo,
} from "./worker_adapter.js";

export {
  normalizeWhatIfSpec,
  parseConfigValue,
  type WhatIfModEdit,
  type WhatIfMutationSpec,
} from "./what_if_spec.js";

export interface WhatIfExecutionOptions {
  readonly apply?: boolean | undefined;
  readonly target?: string | undefined;
  readonly verifyRestore?: boolean | undefined;
  readonly isolatedDerivedStats?: readonly string[] | undefined;
}

export interface WhatIfExecutionResult extends VersionStampMeta {
  readonly ok: true;
  readonly game: "poe2";
  readonly target: string;
  readonly applied: boolean;
  readonly mode: string;
  readonly ops: readonly WhatIfOpResult[];
  readonly delta: Readonly<Record<string, WhatIfMetricDelta>>;
  readonly before: HeadlineDigest;
  readonly after: HeadlineDigest;
  readonly diff: DigestDiff;
  readonly verified: boolean;
  readonly restoreFallback?: string | undefined;
  readonly undoDepth?: number | undefined;
  readonly redoDepth?: number | undefined;
  readonly warnings?: readonly string[] | undefined;
}

function buildDeltaMap(diff: DigestDiff): Record<string, WhatIfMetricDelta> {
  const out: Record<string, WhatIfMetricDelta> = {};
  for (const row of diff.deltas) {
    if (
      typeof row.before === "number" &&
      typeof row.after === "number" &&
      row.delta !== null &&
      Number.isFinite(row.before) &&
      Number.isFinite(row.after)
    ) {
      out[row.stat] = {
        before: roundTo(row.before, 2),
        after: roundTo(row.after, 2),
        delta: roundTo(row.delta, 2),
        deltaPct: row.pct !== null && Number.isFinite(row.pct) ? roundTo(row.pct, 2) : null,
      };
    }
  }
  return out;
}

/**
 * Execute a CoW transactional `what-if` mutation (`equip | tree | skill | config | apply`)
 * with strict `#TG-TS3` `POE2-NO-OP` fail-fast (exit 1), `#34-B4` derived-stat (`Tribute`)
 * isolation + `restoreFallback` passthrough, and undo/redo history protection on `apply: true`.
 */
export async function runWhatIf(
  workerOrTransport: AnalyzerWorker | BridgeTransport,
  rawSpec: Readonly<Record<string, unknown>> | WhatIfMutationSpec,
  options: WhatIfExecutionOptions = {},
): Promise<WhatIfExecutionResult> {
  const worker = ensureAnalyzerWorker(workerOrTransport);
  const spec = isRecord(rawSpec) ? normalizeWhatIfSpec(rawSpec) : rawSpec;
  const doApply = options.apply ?? spec.apply ?? false;
  const target = options.target ?? worker.slotName;

  if (spec.variants !== undefined && spec.variants.length === 0) {
    throw makeNoOpError("Empty `variants` provided to `what-if` (POE2-NO-OP).");
  }
  if (spec.ops !== undefined && spec.ops.length === 0) {
    throw makeNoOpError("Empty `ops` provided to `what-if` (POE2-NO-OP).");
  }

  const beforeCodeForHistory = doApply ? worker.lastGoodCode : null;

  const cowRes = await withCowSnapshot(
    worker,
    async (w) => {
      const outcomes = await applySingleMutationSpec(w, spec, doApply);
      if (outcomes.length === 0) {
        throw makeNoOpError(
          "No mutation specified in `what-if`. Provide at least one equip, tree, skill, config, or modEdit mutation (POE2-NO-OP).",
        );
      }
      const anyChanged = outcomes.some((o) => o.changed && o.op.noOp !== true);
      if (!anyChanged) {
        const reasons = outcomes
          .map((o) => o.noOpReason)
          .filter((r): r is string => r !== undefined && r.length > 0);
        throw makeNoOpError(
          reasons.length > 0
            ? reasons.join("; ")
            : "All `what-if` operations resolved to no-op (POE2-NO-OP).",
          { ops: outcomes.map((o) => o.op) },
        );
      }
      return outcomes;
    },
    {
      apply: doApply,
      scope: "ACTIVE_SETS",
      verifyRestore: options.verifyRestore ?? true,
      isolatedDerivedStats: options.isolatedDerivedStats ?? DERIVED_CACHE_STAT_KEYS,
    },
  );

  let undoDepth: number | undefined;
  let redoDepth: number | undefined;
  if (doApply && worker.slotHistory !== undefined) {
    worker.slotHistory.recordCommit(beforeCodeForHistory, worker.lastGoodCode);
    const depths = worker.slotHistory.getDepths();
    undoDepth = depths.undoDepth;
    redoDepth = depths.redoDepth;
  }

  let info: Record<string, unknown> = {};
  try {
    info = await worker.call("get_build_info", {});
  } catch {
    info = {};
  }

  const ops = cowRes.detail.map((o) => o.op);
  const warnings: string[] = [];
  for (const op of ops) {
    if (op.connectivityWarning) warnings.push(op.connectivityWarning);
    if (op.degradedWarning) warnings.push(op.degradedWarning);
  }
  if (cowRes.restoreFallback !== undefined) {
    warnings.push(cowRes.restoreFallback);
  }

  return attachVersionStamp(
    {
      ok: true as const,
      game: GAME_ID,
      target,
      applied: cowRes.applied,
      mode: cowRes.mode,
      ops,
      delta: buildDeltaMap(cowRes.diff),
      before: cowRes.before,
      after: cowRes.after,
      diff: cowRes.diff,
      verified: cowRes.verified,
      ...(cowRes.restoreFallback !== undefined ? { restoreFallback: cowRes.restoreFallback } : {}),
      ...(undoDepth !== undefined ? { undoDepth } : {}),
      ...(redoDepth !== undefined ? { redoDepth } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    },
    {
      pob2Version: resolveWorkerPobVersion(worker),
      treeVersion: readStringOr(info, "treeVersion") || undefined,
    },
  );
}

export async function runWhatIfVariants(
  workerOrTransport: AnalyzerWorker | BridgeTransport,
  variants: readonly (Readonly<Record<string, unknown>> | WhatIfMutationSpec)[],
  options: Omit<WhatIfExecutionOptions, "apply"> = {},
): Promise<{
  readonly ok: true;
  readonly game: "poe2";
  readonly variantCount: number;
  readonly results: readonly WhatIfExecutionResult[];
}> {
  if (variants.length === 0) {
    throw makeNoOpError("Empty `variants` array passed to `what-if` (POE2-NO-OP).");
  }
  const worker = ensureAnalyzerWorker(workerOrTransport);
  const results: WhatIfExecutionResult[] = [];
  for (const v of variants) {
    results.push(await runWhatIf(worker, v, { ...options, apply: false }));
  }
  return {
    ok: true,
    game: GAME_ID,
    variantCount: results.length,
    results,
  };
}

export async function whatIfEquip(
  workerOrTransport: AnalyzerWorker | BridgeTransport,
  spec: Pick<WhatIfMutationSpec, "slot" | "itemText" | "unequipSlot" | "weaponSwap" | "modEdits">,
  options: WhatIfExecutionOptions = {},
): Promise<WhatIfExecutionResult> {
  return runWhatIf(workerOrTransport, spec, options);
}

export async function whatIfTree(
  workerOrTransport: AnalyzerWorker | BridgeTransport,
  spec: Pick<
    WhatIfMutationSpec,
    | "treeNode"
    | "addNodes"
    | "removeNodes"
    | "treeAction"
    | "allocMode"
    | "anointPreview"
    | "attributeNode"
    | "attribute"
  >,
  options: WhatIfExecutionOptions = {},
): Promise<WhatIfExecutionResult> {
  return runWhatIf(workerOrTransport, spec, options);
}

export async function whatIfSkill(
  workerOrTransport: AnalyzerWorker | BridgeTransport,
  spec: Pick<
    WhatIfMutationSpec,
    "gemGroup" | "gemIndex" | "gemLevel" | "gemQuality" | "gemEnabled" | "set1" | "set2"
  >,
  options: WhatIfExecutionOptions = {},
): Promise<WhatIfExecutionResult> {
  return runWhatIf(workerOrTransport, spec, options);
}

export async function whatIfConfig(
  workerOrTransport: AnalyzerWorker | BridgeTransport,
  spec: Pick<
    WhatIfMutationSpec,
    "level" | "configKey" | "configValue" | "configVars" | "customMods" | "modEdits"
  >,
  options: WhatIfExecutionOptions = {},
): Promise<WhatIfExecutionResult> {
  return runWhatIf(workerOrTransport, spec, options);
}

export async function whatIfApply(
  workerOrTransport: AnalyzerWorker | BridgeTransport,
  rawSpec: Readonly<Record<string, unknown>> | WhatIfMutationSpec,
  options: WhatIfExecutionOptions = {},
): Promise<WhatIfExecutionResult> {
  return runWhatIf(workerOrTransport, rawSpec, { ...options, apply: options.apply ?? true });
}
