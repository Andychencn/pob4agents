// SPDX-License-Identifier: GPL-3.0-only
import {
  AppError,
  EXIT_CODES,
  MAX_SHARE_XML_BYTES,
  ownValue,
  shareCodeToXml,
  validateBuildXml,
  validateUrl,
  xmlToShareCode,
} from "@pob4agents/core";

export type ImportSourceKind =
  | "pobb_in"
  | "poe_ninja"
  | "poe2db"
  | "maxroll"
  | "mobalytics"
  | "wegame"
  | "pastebin"
  | "rentry"
  | "pob2_uri"
  | "https_url"
  | "local_file"
  | "pob_code"
  | "xml"
  | "unknown";

export interface ParsedImportSource {
  readonly kind: ImportSourceKind;
  readonly normalized: string;
  readonly id?: string | undefined;
  readonly downloadUrl?: string | undefined;
}

const POBB_IN_PATTERN =
  /^https?:\/\/(?:www\.)?pobb\.in\/(?:pob\/)?([A-Za-z0-9._-]+?)(?:\/raw)?\/?(?:[?#].*)?$/i;
const POE_NINJA_BUILDS_PATTERN = /^https?:\/\/(?:www\.)?poe\.ninja\/poe2\/builds\/[^\s]+$/i;
const POE_NINJA_CHARACTER_PATTERN =
  /^https?:\/\/(?:www\.)?poe\.ninja\/poe2\/builds\/[^/?#]+\/character\/[^/?#]+\/[^/?#]+/i;
const POE_NINJA_POB_PATTERN =
  /^https?:\/\/(?:www\.)?(?:poe\.ninja\/poe2|poe2\.ninja)\/pob\/(?:raw\/)?([A-Za-z0-9._-]+?)\/?(?:[?#].*)?$/i;
const POE2DB_POB_PATTERN =
  /^https?:\/\/(?:www\.)?poe2db\.tw\/pob\/([A-Za-z0-9._-]+?)(?:\/raw)?\/?(?:[?#].*)?$/i;
const MAXROLL_POB_PATTERN =
  /^https?:\/\/(?:www\.)?maxroll\.gg\/poe2\/(?:api\/)?pob\/([A-Za-z0-9._-]+?)\/?(?:[?#].*)?$/i;
const MOBALYTICS_POE2_PATTERN = /^https?:\/\/(?:www\.)?mobalytics\.gg\/poe-2\/[^\s]+$/i;
const PASTEBIN_PATTERN =
  /^https?:\/\/(?:www\.)?pastebin\.com\/(?:raw\/)?([A-Za-z0-9]+)\/?(?:[?#].*)?$/i;
const RENTRY_PATTERN =
  /^https?:\/\/(?:www\.)?rentry\.co\/(?:paste\/)?([A-Za-z0-9_-]+)(?:\/raw)?\/?(?:[?#].*)?$/i;
const POB2_URI_PATTERN = /^pob2:[/\\]*([a-z0-9]+)[/\\]+([A-Za-z0-9._-]+)$/i;
const POB_CODE_PATTERN = /^[A-Za-z0-9_-]{32,}={0,2}$/;
const WIN_DRIVE_PREFIX_RE = /^[A-Za-z]:[/\\]/;
const LOCAL_SUFFIX_RE = /\.(?:xml|pob|pob2|txt|json)$/i;

const URI_DOWNLOAD_TEMPLATES: Readonly<
  Record<string, { readonly kind: ImportSourceKind; readonly template: string }>
> = {
  pobbin: { kind: "pobb_in", template: "https://pobb.in/pob/{id}" },
  poeninja: { kind: "poe_ninja", template: "https://poe.ninja/poe2/pob/raw/{id}" },
  poe2db: { kind: "poe2db", template: "https://poe2db.tw/pob/{id}/raw" },
  maxroll: { kind: "maxroll", template: "https://maxroll.gg/poe2/api/pob/{id}" },
  pastebin: { kind: "pastebin", template: "https://pastebin.com/raw/{id}" },
  rentry: { kind: "rentry", template: "https://rentry.co/paste/{id}/raw" },
};

export function isWeGameShareUrl(raw: string): boolean {
  return raw.trim().toLowerCase().includes("wegame.com.cn/helper/poe2");
}

export function isPoeNinjaCharacterUrl(raw: string): boolean {
  return POE_NINJA_CHARACTER_PATTERN.test(raw.trim());
}

export function looksLikeLocalFilePath(raw: string): boolean {
  const s = raw.trim();
  if (
    s.length === 0 ||
    s.startsWith("<") ||
    s.includes("\n") ||
    s.includes("://") ||
    s.length >= 260
  ) {
    return false;
  }
  const low = s.toLowerCase();
  if (LOCAL_SUFFIX_RE.test(low)) {
    return true;
  }
  if (WIN_DRIVE_PREFIX_RE.test(s) || s.includes("\\")) {
    return true;
  }
  return (
    s.includes("/") &&
    !low.startsWith("www.") &&
    !low.startsWith("pobb.") &&
    !low.startsWith("poe.") &&
    !low.startsWith("poe2") &&
    !low.startsWith("maxroll.") &&
    !low.startsWith("mobalytics.")
  );
}

export function parseShareUrl(rawUrl: string): {
  readonly kind: ImportSourceKind;
  readonly id?: string | undefined;
  readonly downloadUrl: string;
} | null {
  const raw = rawUrl.trim();
  if (raw.length === 0) {
    return null;
  }
  const uriMatch = POB2_URI_PATTERN.exec(raw);
  if (uriMatch?.[1] !== undefined && uriMatch[2] !== undefined) {
    const entry = ownValue(URI_DOWNLOAD_TEMPLATES, uriMatch[1].toLowerCase());
    if (entry !== undefined) {
      const id = uriMatch[2].replace(/^\/+|\/+$/g, "");
      return {
        kind: entry.kind,
        id,
        downloadUrl: entry.template.replace("{id}", id),
      };
    }
    return null;
  }
  const maxroll = MAXROLL_POB_PATTERN.exec(raw);
  if (maxroll?.[1] !== undefined) {
    return {
      kind: "maxroll",
      id: maxroll[1],
      downloadUrl: `https://maxroll.gg/poe2/api/pob/${maxroll[1]}`,
    };
  }
  const pobb = POBB_IN_PATTERN.exec(raw);
  if (pobb?.[1] !== undefined) {
    return {
      kind: "pobb_in",
      id: pobb[1],
      downloadUrl: `https://pobb.in/pob/${pobb[1]}`,
    };
  }
  const ninjaPob = POE_NINJA_POB_PATTERN.exec(raw);
  if (ninjaPob?.[1] !== undefined) {
    return {
      kind: "poe_ninja",
      id: ninjaPob[1],
      downloadUrl: `https://poe.ninja/poe2/pob/raw/${ninjaPob[1]}`,
    };
  }
  const poe2db = POE2DB_POB_PATTERN.exec(raw);
  if (poe2db?.[1] !== undefined) {
    return {
      kind: "poe2db",
      id: poe2db[1],
      downloadUrl: `https://poe2db.tw/pob/${poe2db[1]}/raw`,
    };
  }
  if (MOBALYTICS_POE2_PATTERN.test(raw)) {
    return { kind: "mobalytics", downloadUrl: raw };
  }
  if (POE_NINJA_BUILDS_PATTERN.test(raw)) {
    return { kind: "poe_ninja", downloadUrl: raw };
  }
  const pastebin = PASTEBIN_PATTERN.exec(raw);
  if (pastebin?.[1] !== undefined) {
    return {
      kind: "pastebin",
      id: pastebin[1],
      downloadUrl: `https://pastebin.com/raw/${pastebin[1]}`,
    };
  }
  const rentry = RENTRY_PATTERN.exec(raw);
  if (rentry?.[1] !== undefined) {
    return {
      kind: "rentry",
      id: rentry[1],
      downloadUrl: `https://rentry.co/paste/${rentry[1]}/raw`,
    };
  }
  return null;
}

/**
 * Pure isomorphic classifier for PoE2 build import sources.
 * Backward-compatible with Phase 0 `pobb_in`, `poe_ninja`, `xml`, `pob_code`, and `unknown` outputs.
 */
export function classifyImportInput(rawInput: string): ParsedImportSource {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { kind: "unknown", normalized: "" };
  }

  if (isWeGameShareUrl(trimmed)) {
    return { kind: "wegame", normalized: trimmed };
  }

  const pobbMatch = POBB_IN_PATTERN.exec(trimmed);
  if (pobbMatch?.[1] !== undefined) {
    return {
      kind: "pobb_in",
      normalized: `https://pobb.in/${pobbMatch[1]}`,
      id: pobbMatch[1],
    };
  }

  if (POE_NINJA_BUILDS_PATTERN.test(trimmed)) {
    return { kind: "poe_ninja", normalized: trimmed };
  }

  const parsedShare = parseShareUrl(trimmed);
  if (parsedShare !== null) {
    return {
      kind: parsedShare.kind,
      normalized: trimmed,
      ...(parsedShare.id !== undefined ? { id: parsedShare.id } : {}),
      downloadUrl: parsedShare.downloadUrl,
    };
  }

  if (trimmed.startsWith("<PathOfBuilding") || trimmed.startsWith("<?xml")) {
    return { kind: "xml", normalized: trimmed };
  }

  if (POB_CODE_PATTERN.test(trimmed)) {
    return { kind: "pob_code", normalized: trimmed };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return { kind: "https_url", normalized: trimmed, downloadUrl: trimmed };
  }

  if (looksLikeLocalFilePath(trimmed)) {
    return { kind: "local_file", normalized: trimmed };
  }

  return { kind: "unknown", normalized: trimmed };
}

const XML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const TREE_BLOCK_RE = /<Tree\b([^>]*)>([\s\S]*?)<\/Tree\s*>/i;
const EMPTY_TREE_RE = /<Tree\b[^>]*\/>/i;
const SPEC_ATTRS_RE = /<Spec\b([^>]*)>/gi;
const ACTIVE_SPEC_ATTR_RE = /\bactiveSpec\s*=\s*["']\s*(\d+)\s*["']/i;
const NODES_ATTR_RE = /\bnodes\s*=\s*["']([^"']*)["']/i;
const FIRST_SPEC_NODES_RE = /<Spec\b[^>]*\bnodes\s*=\s*["']([^"']*)["']/i;

/**
 * Attributes of the active `<Spec>`: the `<Tree activeSpec>`-th of all specs
 * in the tree (the first when out of range), as PoB and the oracle pick it.
 */
export function findActiveSpecAttrs(xmlText: string): string | undefined {
  const xml = xmlText.replace(XML_COMMENT_RE, "");
  const tree = TREE_BLOCK_RE.exec(xml);
  if (tree === null) {
    // `<Tree/>` has no specs; undefined means there is no complete <Tree> at all.
    return EMPTY_TREE_RE.test(xml) ? "" : undefined;
  }
  const specs = [...(tree[2] ?? "").matchAll(SPEC_ATTRS_RE)].map((m) => m[1] ?? "");
  const rawActive = ACTIVE_SPEC_ATTR_RE.exec(tree[1] ?? "")?.[1];
  const activeIdx = rawActive !== undefined ? Number.parseInt(rawActive, 10) : 1;
  return (activeIdx >= 1 && activeIdx <= specs.length ? specs[activeIdx - 1] : specs[0]) ?? "";
}

/** Sorted passive node ids of the active spec. */
export function extractActiveSpecNodeIds(xmlText: string): number[] {
  if (!xmlText.includes("<Spec")) {
    return [];
  }
  const activeAttrs = findActiveSpecAttrs(xmlText);
  // No complete <Tree> (missing, or cut off as in a truncated file): take the
  // first spec with nodes, as the oracle does when the XML does not parse.
  const chosen =
    activeAttrs !== undefined
      ? (NODES_ATTR_RE.exec(activeAttrs)?.[1] ?? "")
      : (FIRST_SPEC_NODES_RE.exec(xmlText)?.[1] ?? "");
  const seen = new Set<number>();
  const numRe = /\d+/g;
  let nm = numRe.exec(chosen);
  while (nm !== null) {
    seen.add(Number.parseInt(nm[0], 10));
    nm = numRe.exec(chosen);
  }
  return [...seen].sort((a, b) => a - b);
}

export function looksLikeHtmlChallengePage(text: string): boolean {
  const head = text.slice(0, 512).trimStart().toLowerCase();
  return (
    head.startsWith("<!doctype html") ||
    head.startsWith("<html") ||
    head.startsWith("<!--") ||
    head.includes("<title>just a moment") ||
    head.includes("cf-browser-verification") ||
    (head.includes("<head>") && head.includes("<body>"))
  );
}

export interface DecodedBuildPayload {
  readonly xml: string;
  readonly code: string;
}

/**
 * Pure decoder for inline PoB2 XML, JSON-wrapped share codes, or base64url zlib/gzip share codes.
 * Hard-blocks PoE1 `<PathOfBuilding>` XML with `POE2-CROSS-GAME-BLOCK` (exit 1).
 */
export function decodeBuildPayloadPure(
  body: string,
  siteKind: string,
  sourceHint?: string | undefined,
): DecodedBuildPayload {
  let text = body.trim();
  if (text.length === 0) {
    throw new AppError(
      "POE2-IMPORT-ERROR",
      "ImportError",
      `Empty build response body from '${siteKind}'.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (text.length > MAX_SHARE_XML_BYTES) {
    throw new AppError(
      "POE2-ZIP-BOMB",
      "SecurityBlock",
      `Build XML from '${siteKind}' exceeded ${Math.floor(MAX_SHARE_XML_BYTES / (1024 * 1024))} MiB limit.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (looksLikeHtmlChallengePage(text)) {
    throw new AppError(
      "POE2-IMPORT-ERROR",
      "ImportError",
      `[POE2-FETCH-BLOCKED] '${siteKind}' returned an HTML page (anti-bot / Cloudflare challenge or invalid link). Export the PoB2 share code manually and pass it to 'pob2 load'.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  if (text.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        const rec = Object.entries(parsed);
        for (const wanted of ["pobCode", "code", "buildCode", "data", "xml"]) {
          const hit = rec.find(([k]) => k === wanted);
          if (hit !== undefined && typeof hit[1] === "string" && hit[1].trim().length > 0) {
            text = hit[1].trim();
            break;
          }
        }
      }
    } catch {
      // Fall through to share-code/XML validation.
    }
  }

  const effHint = sourceHint ?? siteKind;
  if (text.trimStart().startsWith("<")) {
    validateBuildXml(text, { expectedGame: "poe2", sourceHint: effHint });
    return { xml: text, code: xmlToShareCode(text) };
  }

  const decoded = shareCodeToXml(text);
  if (!decoded.includes("<PathOfBuilding")) {
    throw new AppError(
      "POE2-IMPORT-ERROR",
      "ImportError",
      `Response from '${siteKind}' did not contain a valid PoB2 share code or XML.`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  validateBuildXml(decoded, { expectedGame: "poe2", sourceHint: effHint });
  return { xml: decoded, code: text };
}

export function validateImportUrlGate(rawUrl: string): void {
  const trimmed = rawUrl.trim();
  const low = trimmed.toLowerCase();
  if (
    trimmed.includes("://") ||
    low.startsWith("pob:") ||
    low.startsWith("pob2:") ||
    low.startsWith("www.") ||
    low.startsWith("poe") ||
    low.startsWith("maxroll.") ||
    low.startsWith("pobb.") ||
    low.startsWith("mobalytics.")
  ) {
    validateUrl(trimmed, { expectedGame: "poe2", cliSubcommand: "import" });
  }
}
