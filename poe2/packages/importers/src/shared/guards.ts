// SPDX-License-Identifier: GPL-3.0-only
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

export function readOptionalString(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = obj[key];
  return typeof value === "string" ? value : undefined;
}

export function readString(
  obj: Readonly<Record<string, unknown>>,
  key: string,
  fallback = "",
): string {
  const value = obj[key];
  return typeof value === "string" ? value : fallback;
}

export function readOptionalNumber(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): number | undefined {
  const value = obj[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function readOptionalBoolean(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): boolean | undefined {
  const value = obj[key];
  return typeof value === "boolean" ? value : undefined;
}

export function readStringArray(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): readonly string[] {
  const value = obj[key];
  if (!isUnknownArray(value)) {
    return [];
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      out.push(item);
    }
  }
  return out;
}

export function normalizeLookupKey(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeCanonicalKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replaceAll("'", "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function deepCloneJson(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (isUnknownArray(value)) {
    return value.map((item) => deepCloneJson(item));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = deepCloneJson(v);
  }
  return out;
}
