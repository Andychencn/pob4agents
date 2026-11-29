import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createEnvelopeSchema,
  DataFingerprintSchema,
  ErrorEnvelopeSchema,
  SCHEMA_VERSION,
  SchemaDriftReportSchema,
  toJsonSchema,
} from "@pob4agents/schema";
import { z } from "zod";

describe("@pob4agents/schema", () => {
  it("parses success and error envelopes with discriminated union", () => {
    const PingSchema = createEnvelopeSchema(z.object({ pong: z.literal(true) }));

    const okParsed = PingSchema.parse({
      ok: true,
      data: { pong: true },
      meta: {
        schemaVersion: SCHEMA_VERSION,
        tool: "pob2",
        command: "ping",
        durationMs: 1.5,
      },
    });
    assert.equal(okParsed.ok, true);
    assert.equal(okParsed.data.pong, true);

    const errParsed = PingSchema.parse({
      ok: false,
      error: {
        code: "POE2-INVALID-ARGS",
        category: "InvalidArgs",
        message: "Missing required flag",
        exitCode: 1,
        hint: "Run with --help",
      },
      meta: {
        schemaVersion: SCHEMA_VERSION,
        tool: "pob2",
        command: "ping",
      },
    });
    assert.equal(errParsed.ok, false);
    assert.equal(errParsed.error.code, "POE2-INVALID-ARGS");
  });

  it("validates fingerprint and drift schemas", () => {
    const fp = DataFingerprintSchema.parse({
      target: "trade2_meta/intl_stats",
      schemaHash: "a".repeat(64),
      fieldCount: 42,
      generatedAt: "2026-01-01T00:00:00Z",
    });
    assert.equal(fp.fieldCount, 42);

    const report = SchemaDriftReportSchema.parse({
      baselineFingerprint: "a".repeat(64),
      candidateFingerprint: "b".repeat(64),
      drifted: true,
      changes: [
        {
          path: "result[0].entries[0].id",
          kind: "type_changed",
          expected: "string",
          actual: "number",
        },
      ],
    });
    assert.equal(report.drifted, true);
    assert.equal(report.changes.length, 1);
  });

  it("exports draft-2020-12 JSON Schema via Zod v4 helper", () => {
    const jsonSchema = toJsonSchema(ErrorEnvelopeSchema);
    assert.equal(jsonSchema.type, "object");
    assert.equal(typeof jsonSchema.properties, "object");
  });
});
