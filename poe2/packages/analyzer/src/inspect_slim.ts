// SPDX-License-Identifier: GPL-3.0-only
import { isRecord, readStringOr } from "@pob4agents/core";
import { readInteger, readOptionalRecord } from "./worker_adapter.js";

const SLIM_OMITTED_GEM_KEYS = new Set<string>([
  "matchesSocket",
  "naturalMaxLevel",
  "color",
  "fromNode",
  "fromItem",
]);

export function hasEngineDiagnosticIssues(diag: Readonly<Record<string, unknown>>): boolean {
  if (Array.isArray(diag.engineWarnings) && diag.engineWarnings.length > 0) {
    return true;
  }
  const shield = readOptionalRecord(diag, "mainOutputShield");
  if (shield !== undefined) {
    if (shield.triggered === true || shield.installed === false) {
      return true;
    }
    if (
      typeof shield.status === "string" &&
      shield.status.length > 0 &&
      shield.status !== "healthy"
    ) {
      return true;
    }
  }
  const detector = readOptionalRecord(diag, "missingBaseDetector");
  return (
    detector !== undefined &&
    (detector.installed === false || readInteger(detector, "droppedCount", 0) > 0)
  );
}

function setOwnEntry(out: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__" || key === "constructor" || key === "prototype") {
    return;
  }
  Object.defineProperty(out, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function slimWeaponSetState(
  ws: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ws)) {
    if (k !== "hashOverrides" && k !== "nodeModes") {
      setOwnEntry(out, k, v);
    }
  }
  return out;
}

export function slotSelectedItemId(slot: Readonly<Record<string, unknown>>): number {
  return (
    readInteger(slot, "selItemId", 0) ||
    readInteger(slot, "selectedId", 0) ||
    readInteger(slot, "itemId", 0)
  );
}

const SLIM_OFFHAND_VALID_SLOTS = new Set<string>(["Weapon 2", "Weapon 2 Swap"]);

export function slimItemSlot(
  slot: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (!Object.hasOwn(slot, "valid")) {
    return slot;
  }
  const keepOffhandValid = SLIM_OFFHAND_VALID_SLOTS.has(readStringOr(slot, "name").trim());
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(slot)) {
    if (k !== "valid") {
      setOwnEntry(out, k, v);
    } else if (keepOffhandValid) {
      if (typeof v === "boolean") {
        setOwnEntry(out, k, v);
      } else if (Array.isArray(v)) {
        setOwnEntry(out, k, v.length > 0);
      }
    }
  }
  return out;
}

function slimSkillGem(gem: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const name = readStringOr(gem, "name");
  const nameSpec = readStringOr(gem, "nameSpec");
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(gem)) {
    if (SLIM_OMITTED_GEM_KEYS.has(k)) {
      continue;
    }
    if (
      k === "nameZh" &&
      typeof v === "string" &&
      (v === name || (name.length === 0 && v === nameSpec))
    ) {
      continue;
    }
    setOwnEntry(out, k, v);
  }
  return out;
}

export function slimSkillGroup(
  group: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(group)) {
    if ((k === "gems" || k === "gemList") && Array.isArray(v)) {
      setOwnEntry(
        out,
        k,
        v.map((entry) => (isRecord(entry) ? slimSkillGem(entry) : entry)),
      );
    } else {
      setOwnEntry(out, k, v);
    }
  }
  return out;
}
