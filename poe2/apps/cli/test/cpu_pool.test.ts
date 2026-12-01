// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "@pob4agents/core";
import { CpuWorkerPool } from "@pob4agents/pob2-cli";

describe("@pob4agents/pob2-cli CpuWorkerPool", () => {
  it("dispatches concurrent ping tasks across worker_threads and propagates errors", async () => {
    const pool = new CpuWorkerPool(2, {});
    await pool.init();
    try {
      const payloads = ["a", "b", "c", "d", "e", "f"];
      const results = await Promise.all(payloads.map((p) => pool.ping(p)));
      assert.deepEqual(
        results.map((r) => r.echo),
        payloads,
      );
      assert.ok(results.every((r) => Number.isInteger(r.workerId) && r.workerId > 0));

      await assert.rejects(
        () => pool.runCraft("ring-t1-life"),
        (err: unknown) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.code, "POE2-NOT-IMPLEMENTED");
          return true;
        },
      );
    } finally {
      await pool.close();
    }

    await assert.rejects(
      () => pool.ping("after-close"),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.code, "POE2-WORKER-ERROR");
        return true;
      },
    );
  });
});
