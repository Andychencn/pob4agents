// SPDX-License-Identifier: GPL-3.0-only
const LUA_SCAN_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|--[^\n]*|[{}]/g;
const LUA_RETURN_RE = /\breturn\s*\{/;
const KEYED_INT_RE = /\[\s*(\d+)\s*\]\s*=\s*(\d+)/g;
const BARE_INT_RE = /\b(\d+)\b/g;

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extract a direct child Lua table `key = { ... }` without descending into nested tables.
 * When `topLevelReturn` is true, enters the outer `return { ... }` first so only depth-1
 * keys (e.g. top-level `nodes`, `classes`, `jewelSlots`) match — NEVER `groups[N].nodes`.
 */
export function extractLuaTableBody(
  text: string,
  key: string,
  options: { readonly topLevelReturn?: boolean | undefined } = {},
): string | null {
  const topLevelReturn = options.topLevelReturn ?? false;
  let scope = text;
  if (topLevelReturn) {
    const retMatch = LUA_RETURN_RE.exec(text);
    if (retMatch === null) {
      return null;
    }
    scope = text.slice(retMatch.index + retMatch[0].length);
  }

  const keyPat = new RegExp(
    `(?:\\[\\s*"${escapeRegExp(key)}"\\s*\\]|\\b${escapeRegExp(key)}\\b)\\s*=\\s*$`,
  );
  const windowLen = key.length + 24;
  let depth = 0;
  let matchStart: number | null = null;
  let prevBraceEnd = 0;

  LUA_SCAN_RE.lastIndex = 0;
  let tokMatch = LUA_SCAN_RE.exec(scope);
  while (tokMatch !== null) {
    const tok = tokMatch[0];
    const startIdx = tokMatch.index;
    const endIdx = startIdx + tok.length;

    if (tok === "{") {
      if (depth === 0 && matchStart === null) {
        const prefix = scope.slice(Math.max(prevBraceEnd, startIdx - windowLen), startIdx);
        if (keyPat.test(prefix)) {
          matchStart = endIdx;
        }
      }
      depth += 1;
    } else if (tok === "}") {
      if (depth === 0) {
        if (topLevelReturn) {
          return null;
        }
        tokMatch = LUA_SCAN_RE.exec(scope);
        continue;
      }
      depth -= 1;
      if (depth === 0) {
        if (matchStart !== null) {
          return scope.slice(matchStart, startIdx);
        }
        prevBraceEnd = endIdx;
      }
    }
    tokMatch = LUA_SCAN_RE.exec(scope);
  }
  return null;
}

export function splitTopLevelLuaEntries(tableBody: string): string[] {
  const entries: string[] = [];
  let depth = 0;
  let entryStart: number | null = null;

  LUA_SCAN_RE.lastIndex = 0;
  let tokMatch = LUA_SCAN_RE.exec(tableBody);
  while (tokMatch !== null) {
    const tok = tokMatch[0];
    const startIdx = tokMatch.index;
    const endIdx = startIdx + tok.length;
    if (tok === "{") {
      if (depth === 0) {
        entryStart = endIdx;
      }
      depth += 1;
    } else if (tok === "}") {
      if (depth === 0) {
        break;
      }
      depth -= 1;
      if (depth === 0 && entryStart !== null) {
        entries.push(tableBody.slice(entryStart, startIdx));
        entryStart = null;
      }
    }
    tokMatch = LUA_SCAN_RE.exec(tableBody);
  }
  return entries;
}

export function parseLuaIntTable(body: string): Map<number, number> {
  const out = new Map<number, number>();
  KEYED_INT_RE.lastIndex = 0;
  let keyedMatch = KEYED_INT_RE.exec(body);
  let foundKeyed = false;
  while (keyedMatch !== null) {
    const k = keyedMatch[1];
    const v = keyedMatch[2];
    if (k !== undefined && v !== undefined) {
      out.set(Number.parseInt(k, 10), Number.parseInt(v, 10));
      foundKeyed = true;
    }
    keyedMatch = KEYED_INT_RE.exec(body);
  }
  if (foundKeyed) {
    return out;
  }

  let idx = 1;
  BARE_INT_RE.lastIndex = 0;
  let bareMatch = BARE_INT_RE.exec(body);
  while (bareMatch !== null) {
    const v = bareMatch[1];
    if (v !== undefined) {
      out.set(idx, Number.parseInt(v, 10));
      idx += 1;
    }
    bareMatch = BARE_INT_RE.exec(body);
  }
  return out;
}
