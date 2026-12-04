// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { Socket } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { CliErrorEnvelopeSchema } from "@pob4agents/schema";
import { createHttpFetcher, type HttpFetcher, POB2_MANIFEST_URL } from "@pob4agents/updater";
import { captureCli } from "./support/cli.js";

describe("@pob4agents/pob2-cli bootstrap network error classification", () => {
  it("maps stalled download timeouts to POE2-UPDATE-ERROR (exit 1) instead of POE2-INTERNAL-ERROR (exit 5)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cli-boot-net-"));
    const sockets = new Set<Socket>();
    const server = http.createServer((req, res) => {
      if (req.method === "HEAD") {
        res.writeHead(200);
        res.end();
        return;
      }
      // Accept GET and stall so the fetcher's timeout aborts the request.
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.write("<PoBVersion>");
    });
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr !== null && typeof addr !== "string");
    const serverUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const realFetcher = createHttpFetcher({ env: {} });
      const stalledManifestFetcher: HttpFetcher = (url, init) => {
        if (url === POB2_MANIFEST_URL && init?.method === "HEAD") {
          return realFetcher(`${serverUrl}/manifest.xml`, { method: "HEAD", timeoutMs: 2_000 });
        }
        // Short idleTimeoutMs simulates a stalled download stream cleanly without waiting 25s.
        return realFetcher(`${serverUrl}/stalled`, { method: "GET", idleTimeoutMs: 120 });
      };

      const res = await captureCli(["bootstrap", "--json"], {
        runtimeDir: path.join(tmpDir, "rt"),
        env: { POB2_NO_CHANGELOG_NOTICE: "1" },
        fetcher: stalledManifestFetcher,
      });

      assert.equal(res.code, 1, `expected exit 1, got ${res.code}: ${res.stdout}${res.stderr}`);
      assert.equal(res.stderr, "");
      const envelope = CliErrorEnvelopeSchema.parse(JSON.parse(res.stdout));
      assert.equal(envelope.ok, false);
      assert.equal(envelope.code, "POE2-UPDATE-ERROR");
      assert.notEqual(envelope.code, "POE2-INTERNAL-ERROR");
    } finally {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
