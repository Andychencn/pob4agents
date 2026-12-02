// SPDX-License-Identifier: GPL-3.0-only

/** `value` with every RegExp metacharacter escaped, to match it literally. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `value` rounded half up to `decimals` places. */
export function roundDecimals(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
