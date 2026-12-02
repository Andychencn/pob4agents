// SPDX-License-Identifier: GPL-3.0-only

/** A plain object (not null, not an array), for narrowing parsed JSON and RPC payloads. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An array of unknown items, without widening to `any[]` as `Array.isArray` does. */
export function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}
