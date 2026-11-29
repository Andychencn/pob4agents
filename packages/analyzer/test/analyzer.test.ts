import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSkeletonAnalyzer } from "@pob4agents/analyzer";
import { type BridgeTransport, ok } from "@pob4agents/core";

describe("@pob4agents/analyzer", () => {
  it("delegates bridge health check and validates build sources", async () => {
    const transport: BridgeTransport = {
      async start() {
        return ok(undefined);
      },
      async request(req) {
        return ok({ id: req.id, result: {}, durationMs: 1 });
      },
      async health() {
        return ok({ ready: true, backend: "luajit-mock", engineVersion: "0.2.0" });
      },
      async close() {},
    };

    const analyzer = createSkeletonAnalyzer(transport);
    const health = await analyzer.checkBridge();
    assert.equal(health.ok, true);
    if (health.ok) {
      assert.equal(health.value.backend, "luajit-mock");
    }

    const analysis = await analyzer.analyze({ source: "https://pobb.in/Demo123" });
    assert.equal(analysis.ok, false);
    if (!analysis.ok) {
      assert.equal(analysis.error.code, "POE2-NOT-IMPLEMENTED");
    }
  });
});
