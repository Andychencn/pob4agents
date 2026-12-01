// SPDX-License-Identifier: GPL-3.0-only
import { stripPobColorCodes } from "@pob4agents/core";
import {
  type AnalyzerWorker,
  readInteger,
  readRecordArray,
  readStringOr,
} from "./worker_adapter.js";

const LEADING_BRACE_TAGS_RE = /^(?:\{[^}]*\}\s*)+/;
const VARIANT_TAG_RE = /\{variant:([0-9,\s]+)\}/i;
const SELECTED_VARIANT_RE = /^Selected\s+(?:Alt\s+)?Variant:\s*(\d+)\s*$/i;
const RES_IS_LINE_RE = /\b(Fire|Cold|Lightning|Chaos)\s+Resistance\s+is\s+([+-]?\d+)%/i;

const ITEM_HEADER_PREFIXES: readonly string[] = [
  "Rarity:",
  "Unique ID:",
  "Item Level:",
  "Quality:",
  "Sockets:",
  "Rune:",
  "LevelReq:",
  "Implicits:",
  "Variant:",
  "Selected Variant:",
  "Has Alt Variant:",
  "Selected Alt Variant:",
  "League:",
  "Radius:",
  "Limited to:",
];

export interface EquippedItemRaw {
  readonly slot: string;
  readonly itemName: string;
  readonly rawText: string;
}

export interface ResOverrideMatch {
  readonly slot: string;
  readonly itemName: string;
  readonly element: "Fire" | "Cold" | "Lightning" | "Chaos";
  readonly value: number;
  readonly rawValue: string;
  readonly line: string;
  readonly cleanLine: string;
  readonly poB2Effect: "ignored" | "override";
}

export interface ResOverrideScanResult {
  readonly matches: readonly ResOverrideMatch[];
  readonly affectedElements: readonly string[];
  readonly affectedSlots: readonly string[];
  readonly warnings: readonly string[];
}

function normalizeElementName(raw: string): "Fire" | "Cold" | "Lightning" | "Chaos" | null {
  const low = raw.toLowerCase();
  if (low === "fire") return "Fire";
  if (low === "cold") return "Cold";
  if (low === "lightning") return "Lightning";
  if (low === "chaos") return "Chaos";
  return null;
}

export function scanResOverrideLinesInItems(
  equippedItems: readonly EquippedItemRaw[],
): ResOverrideScanResult {
  const matches: ResOverrideMatch[] = [];
  const seenElements: string[] = [];
  const seenSlots: string[] = [];

  for (const item of equippedItems) {
    if (!item.rawText?.toLowerCase().includes("resistance is")) {
      continue;
    }
    const lines = item.rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    const selectedVariants = new Set<number>();
    for (const ln of lines) {
      const mv = SELECTED_VARIANT_RE.exec(ln.trim());
      if (mv?.[1]) {
        selectedVariants.add(Number.parseInt(mv[1], 10));
      }
    }

    for (const ln of lines) {
      const stripped = stripPobColorCodes(ln).trim();
      if (
        stripped.length === 0 ||
        stripped.startsWith("<") ||
        ITEM_HEADER_PREFIXES.some((prefix) => stripped.startsWith(prefix))
      ) {
        continue;
      }
      const vt = VARIANT_TAG_RE.exec(stripped);
      if (vt?.[1] && selectedVariants.size > 0) {
        const variantNums = vt[1]
          .split(",")
          .map((tok) => tok.trim())
          .filter((tok) => /^\d+$/.test(tok))
          .map((tok) => Number.parseInt(tok, 10));
        if (variantNums.length > 0 && !variantNums.some((v) => selectedVariants.has(v))) {
          continue;
        }
      }

      const cleanLine = stripped.replace(LEADING_BRACE_TAGS_RE, "").trim();
      const mRes = RES_IS_LINE_RE.exec(cleanLine);
      if (mRes === null || mRes[1] === undefined || mRes[2] === undefined) {
        continue;
      }
      const element = normalizeElementName(mRes[1]);
      if (element === null) {
        continue;
      }
      const rawNum = mRes[2];
      const value = Number.parseInt(rawNum, 10);
      const poB2Effect: "ignored" | "override" = rawNum.startsWith("+") ? "ignored" : "override";
      matches.push({
        slot: item.slot,
        itemName: item.itemName,
        element,
        value,
        rawValue: `${rawNum}%`,
        line: stripped,
        cleanLine,
        poB2Effect,
      });
      if (!seenElements.includes(element)) {
        seenElements.push(element);
      }
      if (item.slot.length > 0 && !seenSlots.includes(item.slot)) {
        seenSlots.push(item.slot);
      }
    }
  }

  if (matches.length === 0) {
    return { matches: [], affectedElements: [], affectedSlots: [], warnings: [] };
  }

  const details = matches
    .map(
      (m) =>
        `${m.slot}: \`${m.line}\` (${
          m.poB2Effect === "override" ? `overrides total to ${m.rawValue}` : "ignored by PoB2 (+0%)"
        })`,
    )
    .join("; ");
  const elemsStr = seenElements.join("/");
  const slotsStr = seenSlots.join(", ");
  const warning =
    `[res-override-line] Equipped item(s) in ${slotsStr} contain asymmetric PoB2 resistance line(s) ` +
    `affecting ${elemsStr} (${details}). PoB2 treats \`X Resistance is -N%\` as a total-resistance override ` +
    `and ignores positive \`X Resistance is +N%\` lines; verify ${elemsStr} Resistance against the in-game character sheet.`;

  return {
    matches,
    affectedElements: seenElements,
    affectedSlots: seenSlots,
    warnings: [warning],
  };
}

export async function detectWorkerResOverrideLines(
  worker: AnalyzerWorker,
  preloadedListing?: Readonly<Record<string, unknown>>,
): Promise<ResOverrideScanResult> {
  const equipped: EquippedItemRaw[] = [];
  let listing: Readonly<Record<string, unknown>> = {};
  if (preloadedListing !== undefined) {
    listing = preloadedListing;
  } else {
    try {
      listing = await worker.call("list_items", {});
    } catch {
      listing = {};
    }
  }

  const slots = readRecordArray(listing, "slots");
  const items = readRecordArray(listing, "items");
  if (slots.length > 0 && items.length > 0) {
    const byId = new Map<number, Record<string, unknown>>();
    for (const item of items) {
      const id = readInteger(item, "id", 0);
      if (id > 0) {
        byId.set(id, item);
      }
    }
    for (const sl of slots) {
      const slotName = readStringOr(sl, "name").trim();
      const selId =
        readInteger(sl, "selItemId", 0) ||
        readInteger(sl, "selectedId", 0) ||
        readInteger(sl, "itemId", 0);
      if (slotName.length === 0 || selId <= 0) {
        continue;
      }
      const meta = byId.get(selId);
      if (meta === undefined) {
        continue;
      }
      let rawText = readStringOr(meta, "raw");
      if (rawText.length === 0) {
        try {
          const rawRes = await worker.call("item_raw", { id: selId });
          rawText = readStringOr(rawRes, "raw");
        } catch {
          rawText = "";
        }
      }
      if (rawText.length > 0) {
        equipped.push({
          slot: slotName,
          itemName:
            readStringOr(meta, "name") || readStringOr(meta, "baseName") || `Item #${selId}`,
          rawText,
        });
      }
    }
    return scanResOverrideLinesInItems(equipped);
  }

  return scanResOverrideLinesInItems(equipped);
}
