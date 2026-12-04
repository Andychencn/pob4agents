// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTransportWorkerAdapter, discoverRuntimeTreeTopology } from "@pob4agents/analyzer";
import { type BridgeTransport, ok } from "@pob4agents/core";
import { createStatefulMockBridge } from "./mock_bridge.js";

describe("@pob4agents/analyzer runtime tree topology capability gating", () => {
  it("skips get_tree_topology when caps.treeTopology is absent and forwards version when enabled", async () => {
    const calls: Array<{ readonly method: string; readonly params: Record<string, unknown> }> = [];
    const base = createStatefulMockBridge();
    const transport: BridgeTransport = {
      start: base.transport.start,
      health: base.transport.health,
      close: base.transport.close,
      async request(req) {
        calls.push({ method: req.method, params: { ...(req.params ?? {}) } });
        if (req.method === "get_tree_topology") {
          return ok({
            id: req.id,
            ok: true,
            durationMs: 0,
            result: {
              treeVersion: String(req.params?.version ?? "0_5"),
              nodes: [{ id: 100, name: "Start", type: "ClassStart", isClassStart: true }],
            },
          });
        }
        return base.transport.request(req);
      },
    };

    const gatedOut = createTransportWorkerAdapter(transport, { caps: { cowSnapshot: true } });
    const skipped = await discoverRuntimeTreeTopology(gatedOut, { treeVersion: "0_5" });
    assert.equal(skipped.nodes.size, 0);
    assert.equal(
      calls.some((c) => c.method === "get_tree_topology"),
      false,
    );

    const enabled = createTransportWorkerAdapter(transport, {
      caps: { cowSnapshot: true, treeTopology: true },
    });
    const loaded = await discoverRuntimeTreeTopology(enabled, { treeVersion: "0_5" });
    assert.equal(loaded.source, "bridge_runtime");
    assert.equal(loaded.nodes.size, 1);
    assert.deepEqual(calls.find((c) => c.method === "get_tree_topology")?.params, {
      version: "0_5",
    });
  });
});
