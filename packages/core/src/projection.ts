const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPath(
  source: Readonly<Record<string, unknown>>,
  segments: readonly string[],
): {
  readonly found: boolean;
  readonly value: unknown;
} {
  let cursor: unknown = source;
  for (const segment of segments) {
    if (FORBIDDEN_SEGMENTS.has(segment) || !isPlainRecord(cursor)) {
      return { found: false, value: undefined };
    }
    if (!Object.hasOwn(cursor, segment)) {
      return { found: false, value: undefined };
    }
    cursor = cursor[segment];
  }
  return { found: true, value: cursor };
}

function writePath(
  target: Record<string, unknown>,
  segments: readonly string[],
  value: unknown,
): void {
  let cursor = target;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const segment = segments[i];
    if (segment === undefined || FORBIDDEN_SEGMENTS.has(segment)) {
      return;
    }
    const existing = cursor[segment];
    if (isPlainRecord(existing)) {
      cursor = existing;
    } else {
      const next: Record<string, unknown> = {};
      cursor[segment] = next;
      cursor = next;
    }
  }
  const leaf = segments[segments.length - 1];
  if (leaf !== undefined && !FORBIDDEN_SEGMENTS.has(leaf)) {
    cursor[leaf] = value;
  }
}

export function projectFields(
  source: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const rawField of fields) {
    const trimmed = rawField.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const segments = trimmed.split(".").filter((seg) => seg.length > 0);
    if (segments.length === 0 || segments.some((seg) => FORBIDDEN_SEGMENTS.has(seg))) {
      continue;
    }
    const lookup = readPath(source, segments);
    if (lookup.found) {
      writePath(output, segments, lookup.value);
    }
  }
  return output;
}
