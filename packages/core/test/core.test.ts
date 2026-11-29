import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AppError,
  type BridgeTransport,
  EXIT_CODES,
  err,
  mapResult,
  ok,
  projectFields,
  toAppError,
  unwrapOr,
} from "@pob4agents/core";
import { ErrorEnvelopeSchema } from "@pob4agents/schema";

describe("@pob4agents/core", () => {
  it("serializes AppError to schema-valid ErrorEnvelope", () => {
    const error = new AppError("POE2-ENGINE-NOT-FOUND", "EngineUnavailable", "Engine missing", {
      exitCode: EXIT_CODES.ENGINE_UNAVAILABLE,
      hint: "Set POB2_ENGINE_DIR",
    });
    const envelope = error.toErrorEnvelope("status", 3.2);
    const parsed = ErrorEnvelopeSchema.parse(envelope);
    assert.equal(parsed.error.exitCode, 5);
    assert.equal(parsed.error.hint, "Set POB2_ENGINE_DIR");
    assert.equal(toAppError(error), error);
    assert.equal(toAppError(new Error("boom")).code, "POE2-INTERNAL-ERROR");
  });

  it("supports Result combinators", () => {
    const doubled = mapResult(ok(21), (n) => n * 2);
    assert.equal(unwrapOr(doubled, 0), 42);

    const failure = err(new AppError("POE2-INVALID-ARGS", "InvalidArgs", "bad"));
    assert.equal(
      unwrapOr(
        mapResult(failure, () => 1),
        99,
      ),
      99,
    );
  });

  it("projects nested fields safely and blocks prototype pollution", () => {
    const sample = {
      stats: { dps: 125000, ehp: 42000, internal: "skip" },
      name: "Monk",
    };
    const projected = projectFields(sample, [
      "name",
      "stats.dps",
      "stats.missing",
      "__proto__.polluted",
      "constructor.prototype.x",
    ]);
    assert.deepEqual(projected, { name: "Monk", stats: { dps: 125000 } });
  });

  it("allows implementing pure BridgeTransport interface", async () => {
    const mockTransport: BridgeTransport = {
      async start() {
        return ok(undefined);
      },
      async request(req) {
        return ok({ id: req.id, result: { pong: true }, durationMs: 0.5 });
      },
      async health() {
        return ok({ ready: true, backend: "mock" });
      },
      async close() {},
    };
    const health = await mockTransport.health();
    assert.equal(health.ok, true);
    if (health.ok) {
      assert.equal(health.value.backend, "mock");
    }
  });
});
