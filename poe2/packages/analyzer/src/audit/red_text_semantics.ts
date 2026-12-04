// SPDX-License-Identifier: GPL-3.0-only
import { readOptionalBoolean, readStringOr } from "@pob4agents/core";
import { readInteger } from "../worker_adapter.js";

const REVERIE_CONSTANT_FLASK_RE =
  /non-unique\s+life\s+flasks\s+apply\s+their\s+effects\s+constantly/i;
const REVERIE_COMPANION_LINE_RE =
  /(?:^cannot\s+use\s+life\s+flasks$|\d+%\s+less\s+life\s+flask\s+recovery|recovery\s+from\s+life\s+flasks\s+cannot\s+be\s+instant|recovery\s+from\s+your\s+life\s+flasks\s+cannot\s+be\s+applied\s+to\s+anything\s+other\s+than\s+you)/i;
const LEADING_TAGS_RE = /^(?:\{[^{}]*\}\s*)+/;

export const REVERIE_COMBO_IMPACT_SUMMARY =
  "组合联动机制（Reverie 常驻生命药剂）：牺牲手动喝药与部分药剂回复量（该 % less Life Flask Recovery 未被 PoB2 建模），换取非暗金生命药剂效果常驻生效（与 Herbalism 等药剂回复加成联动提供常驻生命回复）；属收益与代价并存的机制置换，不可单向判为纯负面或面板纯虚高。";

export interface SemanticComboMatch {
  readonly combinedLine: string;
  readonly consumedExtraCount: number;
  readonly impactSummary: string;
  readonly directionHint: "uncertain";
}

export interface ItemSemanticComboIndex {
  readonly primaryByIndex: ReadonlyMap<number, SemanticComboMatch>;
  readonly skipIndices: ReadonlySet<number>;
}

function stripTags(line: string): string {
  return line.trim().replace(LEADING_TAGS_RE, "").trim();
}

/**
 * Group multi-line synergistic item red-text lines (e.g. `Reverie` constant Life Flask
 * trade-off lines) so they are triaged as one balanced semantic entry instead of
 * splitting the downside (`% less Life Flask Recovery`) from the upside (`apply constantly`).
 */
export function buildItemSemanticComboIndex(
  items: readonly Readonly<Record<string, unknown>>[],
): ItemSemanticComboIndex {
  const byItem = new Map<
    string,
    Array<{ readonly idx: number; readonly line: string; readonly isAnchor: boolean }>
  >();

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item === undefined) {
      continue;
    }
    const rawLine = readStringOr(item, "line").trim();
    if (rawLine.length === 0) {
      continue;
    }
    const clean = stripTags(rawLine);
    const isAnchor = REVERIE_CONSTANT_FLASK_RE.test(clean);
    const isCompanion = !isAnchor && REVERIE_COMPANION_LINE_RE.test(clean);
    if (!isAnchor && !isCompanion) {
      continue;
    }
    const slot = readStringOr(item, "slot");
    const itemId = readInteger(item, "itemId", 0);
    const sourceName = readStringOr(item, "itemName") || slot || "Unknown Item";
    const inWs = readOptionalBoolean(item, "inWeaponSetActive") ?? true;
    const key = `${slot}\0${itemId}\0${sourceName.toLowerCase()}\0${String(inWs)}`;
    let list = byItem.get(key);
    if (list === undefined) {
      list = [];
      byItem.set(key, list);
    }
    list.push({ idx: i, line: rawLine, isAnchor });
  }

  const primaryByIndex = new Map<number, SemanticComboMatch>();
  const skipIndices = new Set<number>();

  for (const list of byItem.values()) {
    const hasAnchor = list.some((x) => x.isAnchor);
    if (!hasAnchor || list.length < 2) {
      continue;
    }
    const first = list[0];
    if (first === undefined) {
      continue;
    }
    const uniqueLines: string[] = [];
    const seen = new Set<string>();
    for (const entry of list) {
      const norm = entry.line.toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        uniqueLines.push(entry.line);
      }
      if (entry.idx !== first.idx) {
        skipIndices.add(entry.idx);
      }
    }
    primaryByIndex.set(first.idx, {
      combinedLine: uniqueLines.join("; "),
      consumedExtraCount: list.length - 1,
      impactSummary: REVERIE_COMBO_IMPACT_SUMMARY,
      directionHint: "uncertain",
    });
  }

  return { primaryByIndex, skipIndices };
}
