// SPDX-License-Identifier: GPL-3.0-only
import { type AnalyzerWorker, probeAndTriageRedText } from "@pob4agents/analyzer";
import { type BridgeTransport, isUnknownArray } from "@pob4agents/core";
import type { RedTextGateSummary } from "@pob4agents/schema";
import type { DaemonSlotRecord } from "../types.js";

export const RED_TEXT_PROBE_DEGRADED_PREFIX = "[red-text-probe-degraded]" as const;

export function formatRedTextGateWarning(summary: RedTextGateSummary): string {
  return `[RED-TEXT-GATE] ${summary.coreCount} core red-text lines unconfirmed (gateKey=${summary.gateKey ?? "none"}; see pob2 audit)`;
}

export function clearSlotRedTextGate(rec: DaemonSlotRecord): void {
  rec.redTextGate = undefined;
  rec.ackedGateKey = undefined;
}

export function updateSlotRedTextGate(rec: DaemonSlotRecord, summary: RedTextGateSummary): void {
  rec.redTextGate = { rev: rec.rev, summary };
  if (summary.gateKey === null || rec.ackedGateKey !== summary.gateKey) {
    rec.ackedGateKey = undefined;
  }
}

export async function refreshSlotRedTextGate(
  rec: DaemonSlotRecord,
  worker: AnalyzerWorker | BridgeTransport,
): Promise<RedTextGateSummary> {
  const { audit, probeOk } = await probeAndTriageRedText(worker);
  if (probeOk) {
    updateSlotRedTextGate(rec, audit.gate);
  } else if (rec.redTextGate?.rev === rec.rev) {
    rec.redTextGate = undefined;
  }
  return audit.gate;
}

export async function ensureSlotRedTextGate(
  rec: DaemonSlotRecord,
  worker: AnalyzerWorker | BridgeTransport,
): Promise<RedTextGateSummary> {
  if (rec.redTextGate !== undefined && rec.redTextGate.rev === rec.rev) {
    return rec.redTextGate.summary;
  }
  return refreshSlotRedTextGate(rec, worker);
}

export function recordSlotRedTextAck(
  rec: DaemonSlotRecord,
  summary: RedTextGateSummary,
  ack: string | undefined,
): void {
  if (ack === undefined || summary.gateKey === null) {
    return;
  }
  if (ack.trim() === summary.gateKey) {
    rec.ackedGateKey = summary.gateKey;
  }
}

export function appendRedTextGateWarningIfNeeded(
  rec: DaemonSlotRecord,
  summary: RedTextGateSummary,
  ack: string | undefined,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  recordSlotRedTextAck(rec, summary, ack);
  if (!summary.required || summary.gateKey === null) {
    return payload;
  }
  if (rec.ackedGateKey === summary.gateKey) {
    return payload;
  }
  const warning = formatRedTextGateWarning(summary);
  const existing = isUnknownArray(payload.warnings)
    ? payload.warnings.filter((w): w is string => typeof w === "string")
    : [];
  if (existing.includes(warning)) {
    return payload;
  }
  return { ...payload, warnings: [...existing, warning] };
}
