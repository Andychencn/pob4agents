// SPDX-License-Identifier: GPL-3.0-only

/** A PoB colour code (`^7`, `^xRRGGBB`); global, so use it only with `replace`. */
export const POB_COLOR_CODE_RE = /\^(?:x[0-9A-Fa-f]{6}|\d)/g;

/** `value` with every RegExp metacharacter escaped, to match it literally. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Full-width Chinese comma, colon, parentheses, percent and enumeration comma as ASCII. */
export function normalizeZhPunct(text: string): string {
  return text
    .replaceAll("，", ",")
    .replaceAll("：", ":")
    .replaceAll("（", "(")
    .replaceAll("）", ")")
    .replaceAll("％", "%")
    .replaceAll("、", ",");
}

/** Every UTF-16 unit of `text` is ASCII. */
export function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 0x7f) {
      return false;
    }
  }
  return true;
}

/** A name as a lookup key: trimmed, lower-case, inner whitespace runs as one space. */
export function normalizeLookupKey(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

/** `value` rounded half up to `decimals` places. */
export function roundDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
