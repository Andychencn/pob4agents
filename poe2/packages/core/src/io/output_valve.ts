// SPDX-License-Identifier: GPL-3.0-only
export const OUTPUT_HIGH_WATER_CHARS = 16_000 as const;
export const DEFAULT_HIGH_WATER_PREVIEW_CHARS = 2_000 as const;

export type OutputValveAction = "passthrough" | "high_water_guided";

export interface TextOutputValveOptions {
  readonly isJson?: boolean | undefined;
  readonly highWaterChars?: number | undefined;
  readonly previewChars?: number | undefined;
}

export interface TextOutputValveResult {
  readonly text: string;
  readonly action: OutputValveAction;
  readonly codepoints: number;
  readonly truncated: boolean;
}

/**
 * Count Unicode scalar values (codepoints) accurately without splitting surrogate pairs
 * or raw UTF-8 byte sequences.
 */
export function countCodepoints(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
      }
    }
    count += 1;
  }
  return count;
}

/**
 * Slice a string to at most `maxCodepoints` Unicode codepoints (NEVER splitting a UTF-16 surrogate pair).
 */
export function sliceCodepoints(text: string, maxCodepoints: number): string {
  if (maxCodepoints <= 0 || text.length === 0) {
    return "";
  }
  let count = 0;
  let idx = 0;
  while (idx < text.length && count < maxCodepoints) {
    const code = text.charCodeAt(idx);
    if (code >= 0xd800 && code <= 0xdbff && idx + 1 < text.length) {
      const next = text.charCodeAt(idx + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        idx += 2;
        count += 1;
        continue;
      }
    }
    idx += 1;
    count += 1;
  }
  return text.slice(0, idx);
}

/**
 * `#TG-TS4` pure stateless high-water output safety valve:
 * - NEVER alters `--json` output (`options.isJson === true`).
 * - Strictly counts Unicode codepoints (never raw UTF-8 byte slicing or split UTF-16 surrogates).
 * - NEVER writes spill files to disk or `%LOCALAPPDATA%`.
 * - At `> 16,000` codepoints: returns bounded preview + guidance to narrow via `--fields`/`--section`/`--slot`/`--limit` or write full text with `--out <file>`.
 */
export function applyTextOutputValve(
  text: string,
  options: TextOutputValveOptions = {},
): TextOutputValveResult {
  const codepoints = countCodepoints(text);

  if (options.isJson === true) {
    return {
      text,
      action: "passthrough",
      codepoints,
      truncated: false,
    };
  }

  const highWaterChars = options.highWaterChars ?? OUTPUT_HIGH_WATER_CHARS;

  if (codepoints > highWaterChars) {
    const previewLimit = options.previewChars ?? DEFAULT_HIGH_WATER_PREVIEW_CHARS;
    const preview = sliceCodepoints(text, previewLimit).trimEnd();
    const guidance = [
      `[POE2-OUTPUT-VALVE] Human-readable output (${codepoints} chars) exceeded the ${highWaterChars}-char high-water limit.`,
      "Narrow the query with `--fields <path1,path2>`, `--section <name>`, `--slot <slot>`, or `--limit <n>` (or pass `--out <file>` / `--json` for full output).",
      "--- Preview ---",
      preview,
      `... [omitted ${codepoints - countCodepoints(preview)} chars; re-run with --fields / --section / --slot / --limit, or --out <file>]`,
    ].join("\n");
    return {
      text: guidance,
      action: "high_water_guided",
      codepoints,
      truncated: true,
    };
  }

  return {
    text,
    action: "passthrough",
    codepoints,
    truncated: false,
  };
}
