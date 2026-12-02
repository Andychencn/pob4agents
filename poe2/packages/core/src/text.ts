// SPDX-License-Identifier: GPL-3.0-only

/** A PoB colour code (`^7`, `^xRRGGBB`); global, so use it only with `replace`. */
export const POB_COLOR_CODE_RE = /\^(?:x[0-9A-Fa-f]{6}|\d)/g;

/** `value` with every RegExp metacharacter escaped, to match it literally. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `value` rounded half up to `decimals` places. */
export function roundDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
