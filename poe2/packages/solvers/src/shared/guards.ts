// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, err, ok, type Result } from "@pob4agents/core";

export type Realm = "intl" | "tw" | "cn";

export const REALMS = ["intl", "tw", "cn"] as const;

export const REALM_URLS: Readonly<Record<Realm, string>> = {
  intl: "https://www.pathofexile.com",
  tw: "https://pathofexile.tw",
  cn: "https://poe.game.qq.com",
};

export interface SecurableTrade2Status {
  readonly option: "securable";
}

export function isRealm(value: string): value is Realm {
  return value === "intl" || value === "tw" || value === "cn";
}

export function parseRealm(raw: string): Result<Realm> {
  const normalized = raw.trim().toLowerCase();
  if (isRealm(normalized)) {
    return ok(normalized);
  }
  return err(
    new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Unsupported realm: ${raw} (expected intl|tw|cn)`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    ),
  );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

export function readOptionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  return typeof val === "string" ? val : undefined;
}

export function readString(obj: Record<string, unknown>, key: string, fallback = ""): string {
  const val = obj[key];
  return typeof val === "string" ? val : fallback;
}

export function readOptionalNumber(obj: Record<string, unknown>, key: string): number | undefined {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

export function readNumber(obj: Record<string, unknown>, key: string, fallback = 0): number {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

export function readOptionalBoolean(
  obj: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const val = obj[key];
  return typeof val === "boolean" ? val : undefined;
}

export function readBoolean(obj: Record<string, unknown>, key: string, fallback = false): boolean {
  const val = obj[key];
  return typeof val === "boolean" ? val : fallback;
}

export function readStringArray(obj: Record<string, unknown>, key: string): readonly string[] {
  const val = obj[key];
  if (!isUnknownArray(val)) {
    return [];
  }
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === "string") {
      out.push(item);
    }
  }
  return out;
}

export function readNumberArray(obj: Record<string, unknown>, key: string): readonly number[] {
  const val = obj[key];
  if (!isUnknownArray(val)) {
    return [];
  }
  const out: number[] = [];
  for (const item of val) {
    if (typeof item === "number" && Number.isFinite(item)) {
      out.push(item);
    }
  }
  return out;
}

export function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareStringArrays(a: readonly string[], b: readonly string[]): number {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i += 1) {
    const ai = a[i] ?? "";
    const bi = b[i] ?? "";
    if (ai !== bi) {
      return ai < bi ? -1 : 1;
    }
  }
  return a.length - b.length;
}

export function roundDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function normLookupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

export function encodeTrade2SearchUrl(
  realm: Realm,
  league: string,
  payload: Readonly<Record<string, unknown>>,
): string {
  const base = REALM_URLS[realm];
  const leagueSeg = encodeURIComponent(league);
  const compact = JSON.stringify(payload);
  const q = encodeURIComponent(compact);
  return `${base}/trade2/search/poe2/${leagueSeg}?q=${q}`;
}

export function makeSecurableStatus(): SecurableTrade2Status {
  return { option: "securable" };
}
