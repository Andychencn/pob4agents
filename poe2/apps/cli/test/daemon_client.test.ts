// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { AppError } from "@pob4agents/core";
import { callDaemon, readDaemonState, writeDaemonState } from "@pob4agents/pob2-cli";

function listenDroppingServer(): Promise<{ readonly port: number; close(): Promise<void> }> {
  const server = net.createServer((socket) => {
    socket.once("data", () => {
      socket.destroy();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = addr !== null && typeof addr === "object" ? addr.port : 0;
      resolve({
        port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

describe("daemon client transport failures", () => {
  it("keeps the state of a live daemon whose connection drops mid-request", async () => {
    const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-daemon-client-"));
    const server = await listenDroppingServer();
    try {
      writeDaemonState(runtimeDir, {
        game: "poe2",
        pid: process.pid,
        host: "127.0.0.1",
        port: server.port,
        token: "t".repeat(64),
        started_at: new Date().toISOString(),
        pob_dir: runtimeDir,
      });

      await assert.rejects(
        callDaemon("load", { source: "x" }, { runtimeDir, autoStart: false, timeoutMs: 5_000 }),
        (err: unknown) =>
          err instanceof AppError &&
          err.code === "POE2-DAEMON-ERROR" &&
          err.message.includes("Lost the connection"),
      );
      assert.notEqual(readDaemonState(runtimeDir), null, "state of a live daemon must survive");
    } finally {
      await server.close();
      fs.rmSync(runtimeDir, { recursive: true, force: true });
    }
  });
});
