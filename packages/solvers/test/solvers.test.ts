import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSkeletonRelicSolver, validateRelicGridDimensions } from "@pob4agents/solvers";

describe("@pob4agents/solvers", () => {
  it("validates relic grid bounds cleanly", () => {
    const valid = validateRelicGridDimensions(6, 4);
    assert.equal(valid.ok, true);

    const invalid = validateRelicGridDimensions(0, 4);
    assert.equal(invalid.ok, false);
    if (!invalid.ok) {
      assert.equal(invalid.error.code, "POE2-INVALID-ARGS");
    }
  });

  it("returns POE2-NOT-IMPLEMENTED for valid skeleton solve requests", () => {
    const solver = createSkeletonRelicSolver();
    const res = solver.solve({
      gridWidth: 6,
      gridHeight: 4,
      relics: [{ id: "r1", width: 2, height: 1, score: 10 }],
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, "POE2-NOT-IMPLEMENTED");
    }
  });
});
