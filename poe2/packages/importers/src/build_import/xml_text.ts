// SPDX-License-Identifier: GPL-3.0-only
/** Text-level helpers for PoB build XML, which the importers read with regexes. */

const MAX_CODE_POINT = 0x10ffff;

function fromCodePointOr(cp: number, fallback: string): string {
  return Number.isInteger(cp) && cp >= 0 && cp <= MAX_CODE_POINT
    ? String.fromCodePoint(cp)
    : fallback;
}

/** Decode the five named XML entities and numeric character references in one pass. */
export function decodeXmlEntities(text: string): string {
  if (!text.includes("&")) {
    return text;
  }
  return text.replace(
    /&(apos|quot|lt|gt|amp|#\d+|#x[0-9a-fA-F]+);/g,
    (full, entity: string): string => {
      switch (entity) {
        case "apos":
          return "'";
        case "quot":
          return '"';
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "amp":
          return "&";
        default:
          return entity.startsWith("#x")
            ? fromCodePointOr(Number.parseInt(entity.slice(2), 16), full)
            : fromCodePointOr(Number.parseInt(entity.slice(1), 10), full);
      }
    },
  );
}

/** The decoded value of attribute `name` in a tag's attribute text, if present. */
export function readXmlAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const m = re.exec(attrs);
  const val = m?.[1] ?? m?.[2];
  return val !== undefined ? decodeXmlEntities(val) : undefined;
}
