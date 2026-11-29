import { z } from "zod";

export type JsonSchemaTarget = "draft-2020-12" | "draft-7";

export interface ToJsonSchemaOptions {
  readonly target?: JsonSchemaTarget;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function toJsonSchema(
  schema: z.ZodType,
  options: ToJsonSchemaOptions = {},
): Record<string, unknown> {
  const target = options.target ?? "draft-2020-12";
  const raw: unknown = z.toJSONSchema(schema, { target });
  if (!isPlainRecord(raw)) {
    throw new Error("Zod toJSONSchema did not return a JSON object");
  }
  return raw;
}
