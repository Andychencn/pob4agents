export type ImportSourceKind = "pobb_in" | "poe_ninja" | "pob_code" | "xml" | "unknown";

export interface ParsedImportSource {
  readonly kind: ImportSourceKind;
  readonly normalized: string;
  readonly id?: string;
}

const POBB_IN_PATTERN = /^https?:\/\/(?:www\.)?pobb\.in\/([A-Za-z0-9_-]+)\/?$/i;
const POE_NINJA_PATTERN = /^https?:\/\/(?:www\.)?poe\.ninja\/poe2\/builds\/[^\s]+$/i;
const POB_CODE_PATTERN = /^[A-Za-z0-9_-]{32,}={0,2}$/;

export function classifyImportInput(rawInput: string): ParsedImportSource {
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return { kind: "unknown", normalized: "" };
  }

  const pobbMatch = POBB_IN_PATTERN.exec(trimmed);
  if (pobbMatch?.[1]) {
    return {
      kind: "pobb_in",
      normalized: `https://pobb.in/${pobbMatch[1]}`,
      id: pobbMatch[1],
    };
  }

  if (POE_NINJA_PATTERN.test(trimmed)) {
    return { kind: "poe_ninja", normalized: trimmed };
  }

  if (trimmed.startsWith("<PathOfBuilding") || trimmed.startsWith("<?xml")) {
    return { kind: "xml", normalized: trimmed };
  }

  if (POB_CODE_PATTERN.test(trimmed)) {
    return { kind: "pob_code", normalized: trimmed };
  }

  return { kind: "unknown", normalized: trimmed };
}
