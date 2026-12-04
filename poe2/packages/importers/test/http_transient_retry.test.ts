// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import { AppError } from "@pob4agents/core";
import { createNetHttpClient, resolvePoe2BuildSource } from "@pob4agents/importers";

const SAMPLE_POE2_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  "<PathOfBuilding2>",
  '  <Build level="90" className="Ranger" ascendClassName="Deadeye" />',
  '  <Tree activeSpec="1"><Spec treeVersion="0_5" classId="2" ascendClassId="1" nodes="1,2" /></Tree>',
  "  <Items />",
  "  <Skills />",
  "</PathOfBuilding2>",
].join("\n");

async function startLoopbackServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, attempt: number) => void,
): Promise<{
  readonly url: string;
  readonly getAttempts: () => number;
  close(): Promise<void>;
}> {
  let attempts = 0;
  const server = http.createServer((req, res) => {
    attempts += 1;
    handler(req, res, attempts);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("loopback server did not bind a TCP port");
  }
  return {
    url: `http://127.0.0.1:${address.port}/build.xml`,
    getAttempts: () => attempts,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

describe("@pob4agents/importers transient network retry on build load/import", () => {
  it("retries once after a real loopback ECONNRESET socket drop and succeeds on attempt 2", async () => {
    const server = await startLoopbackServer((req, res, attempt) => {
      if (attempt === 1) {
        req.socket.destroy();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(SAMPLE_POE2_XML);
    });
    try {
      const sleeps: number[] = [];
      const client = createNetHttpClient({
        retrySleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      const resolved = await resolvePoe2BuildSource(server.url, {
        client,
        allowLoopbackForTest: true,
      });
      assert.equal(server.getAttempts(), 2);
      assert.deepEqual(sleeps, [600]);
      assert.ok(resolved.xml.includes("<PathOfBuilding2>"));
    } finally {
      await server.close();
    }
  });

  it("never retries HTTP 4xx/5xx status responses (404, 400, 403, 429, 500)", async () => {
    for (const status of [404, 400, 403, 429, 500]) {
      const server = await startLoopbackServer((_req, res) => {
        res.writeHead(status, { "Content-Type": "text/plain" });
        res.end(`status ${status}`);
      });
      try {
        const sleeps: number[] = [];
        const client = createNetHttpClient({
          retrySleep: async (ms) => {
            sleeps.push(ms);
          },
        });
        await assert.rejects(
          resolvePoe2BuildSource(server.url, {
            client,
            allowLoopbackForTest: true,
          }),
          (err: unknown) => err instanceof AppError && err.code === "POE2-IMPORT-ERROR",
        );
        assert.equal(server.getAttempts(), 1, `HTTP ${status} must not be retried`);
        assert.deepEqual(sleeps, []);
      } finally {
        await server.close();
      }
    }
  });

  it("fails cleanly after exactly 2 attempts when consecutive transient socket resets occur", async () => {
    const server = await startLoopbackServer((req) => {
      req.socket.destroy();
    });
    try {
      const sleeps: number[] = [];
      const client = createNetHttpClient({
        retrySleep: async (ms) => {
          sleeps.push(ms);
        },
      });
      await assert.rejects(
        resolvePoe2BuildSource(server.url, {
          client,
          allowLoopbackForTest: true,
        }),
        (err: unknown) => err instanceof AppError && err.code === "POE2-IMPORT-ERROR",
      );
      assert.equal(server.getAttempts(), 2);
      assert.deepEqual(sleeps, [600]);
    } finally {
      await server.close();
    }
  });

  it("walks nested err.cause chains for ETIMEDOUT / UND_ERR_SOCKET and skips non-transient or cyclic errors", async () => {
    for (const code of ["ETIMEDOUT", "UND_ERR_SOCKET"]) {
      let calls = 0;
      const sleeps: number[] = [];
      const client = createNetHttpClient({
        retrySleep: async (ms) => {
          sleeps.push(ms);
        },
        transport: async () => {
          calls += 1;
          if (calls === 1) {
            const inner = Object.assign(new Error(`inner ${code}`), { code });
            throw new Error("fetch failed", { cause: inner });
          }
          return { status: 200, headers: {}, body: Buffer.from("ok", "utf8") };
        },
      });
      const resp = await client.request({ method: "GET", url: "https://pobb.in/demo/raw" });
      assert.equal(resp.status, 200);
      assert.equal(calls, 2);
      assert.deepEqual(sleeps, [600]);
    }

    // Non-transient DNS/parse errors and cyclic causes must not retry or loop.
    let nonTransientCalls = 0;
    const nonTransientSleeps: number[] = [];
    const client = createNetHttpClient({
      retrySleep: async (ms) => {
        nonTransientSleeps.push(ms);
      },
      transport: async () => {
        nonTransientCalls += 1;
        const cyclic = Object.assign(new Error("dns failure"), { code: "ENOTFOUND" });
        Object.defineProperty(cyclic, "cause", { value: cyclic, configurable: true });
        throw cyclic;
      },
    });
    await assert.rejects(
      client.request({ method: "GET", url: "https://pobb.in/demo/raw" }),
      (err: unknown) => err instanceof AppError && err.code === "POE2-IMPORT-ERROR",
    );
    assert.equal(nonTransientCalls, 1);
    assert.deepEqual(nonTransientSleeps, []);
  });

  it("does not retry when AbortSignal is aborted before request, during backoff, or when timeout budget is spent", async () => {
    // 1. Pre-aborted signal -> 0 calls
    let preAbortCalls = 0;
    const preAbortClient = createNetHttpClient({
      transport: async () => {
        preAbortCalls += 1;
        return { status: 200, headers: {}, body: Buffer.from("ok", "utf8") };
      },
    });
    const preController = new AbortController();
    preController.abort("user cancelled");
    await assert.rejects(
      preAbortClient.request({
        method: "GET",
        url: "https://pobb.in/demo/raw",
        signal: preController.signal,
      }),
      /aborted/,
    );
    assert.equal(preAbortCalls, 0);

    // 2. Aborted during backoff sleep -> stops immediately with 1 attempt
    let midAbortCalls = 0;
    const midController = new AbortController();
    const midAbortClient = createNetHttpClient({
      transientRetryDelayMs: 5_000,
      transport: async () => {
        midAbortCalls += 1;
        setTimeout(() => midController.abort("cancelled during backoff"), 10);
        throw Object.assign(new Error("reset"), { code: "ECONNRESET" });
      },
    });
    await assert.rejects(
      midAbortClient.request({
        method: "GET",
        url: "https://pobb.in/demo/raw",
        signal: midController.signal,
      }),
      /aborted/,
    );
    assert.equal(midAbortCalls, 1);

    // 3. Total timeout budget already exhausted on attempt 1 -> 0 retries
    let timedOutCalls = 0;
    const timedOutSleeps: number[] = [];
    const timeoutClient = createNetHttpClient({
      retrySleep: async (ms) => {
        timedOutSleeps.push(ms);
      },
      transport: async () => {
        timedOutCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        throw Object.assign(new Error("tcp timeout"), { code: "ETIMEDOUT" });
      },
    });
    await assert.rejects(
      timeoutClient.request({
        method: "GET",
        url: "https://pobb.in/demo/raw",
        timeoutMs: 10,
      }),
      (err: unknown) => err instanceof AppError && err.code === "POE2-IMPORT-ERROR",
    );
    assert.equal(timedOutCalls, 1);
    assert.deepEqual(timedOutSleeps, []);
  });
});
