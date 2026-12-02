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

/** Longest argument an error message repeats; longer ones are named by size only. */
/** Code points, as the inline-input guard counts them, so an emoji is one character, not two. */
function codePointLength(text: string): number {
  let n = 0;
  for (const _ of text) {
    n += 1;
  }
  return n;
}

const MAX_ECHOED_ARG_CHARS = 40;

/**
 * `token` as an error message may show it. A long one may be a pasted build or item, which
 * the inline-input guard promises never to echo, so only its length is shown.
 */
export function echoArg(token: string): string {
  const n = codePointLength(token);
  return n <= MAX_ECHOED_ARG_CHARS ? token : `<${n}-char argument>`;
}

/** Longest URL, mod or base name an error message repeats in full. */
const MAX_ECHOED_TEXT_CHARS = 120;

/**
 * `text` as an error message may show it, for values people must see to fix them: proxy and
 * mirror URLs, mod and base names. One line up to MAX_ECHOED_TEXT_CHARS is shown; anything
 * longer or multi-line may be a pasted build or item and is named by size only.
 */
export function echoText(text: string): string {
  const n = codePointLength(text);
  return n <= MAX_ECHOED_TEXT_CHARS && !/[\r\n]/.test(text) ? text : `<${n}-char argument>`;
}

/** Longest path an error message repeats: the classic Windows MAX_PATH, past which a real path is rare. */
const MAX_ECHOED_PATH_CHARS = 260;

/**
 * `filePath` as an error message may show it. Real paths often pass echoArg's bound, so they
 * get MAX_PATH instead; a pasted build or item given where a path goes is longer or spans lines,
 * and is named by size only.
 */
export function echoPath(filePath: string): string {
  const n = codePointLength(filePath);
  return n <= MAX_ECHOED_PATH_CHARS && !/[\r\n]/.test(filePath) ? filePath : `<${n}-char path>`;
}
