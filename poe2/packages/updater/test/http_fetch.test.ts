// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { createHttpFetcher, latestReleaseTag } from "@pob4agents/updater";

/** A forward proxy that records each request and answers plain-HTTP ones itself. */
async function startRecordingProxy(): Promise<{
  readonly url: string;
  readonly seen: string[];
  close(): Promise<void>;
}> {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(
      `${req.method ?? ""} ${req.url ?? ""} auth=${req.headers["proxy-authorization"] ?? ""}`,
    );
    if (req.url === "http://upstream.invalid/moved") {
      res.writeHead(302, { location: "/final" });
      res.end();
      return;
    }
    res.end(`proxied ${req.url ?? ""}`);
  });
  server.on("connect", (req, socket) => {
    seen.push(`CONNECT ${req.url ?? ""}`);
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("proxy did not bind a TCP port");
  }
  const { port } = address;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

describe("@pob4agents/updater proxy-aware HTTP client", () => {
  let proxy: Awaited<ReturnType<typeof startRecordingProxy>>;
  before(async () => {
    proxy = await startRecordingProxy();
  });
  after(async () => {
    await proxy.close();
  });

  it("sends requests through the proxy with its credentials and follows redirects", async () => {
    proxy.seen.length = 0;
    const auth = proxy.url.replace("http://", "http://u%40x:p%3Aw@");
    const fetcher = createHttpFetcher({ proxy: auth, env: {} });
    const resp = await fetcher("http://upstream.invalid/moved", { timeoutMs: 5_000 });
    assert.equal(resp.status, 200);
    assert.equal(resp.url, "http://upstream.invalid/final");
    assert.equal(Buffer.from(resp.body).toString("utf8"), "proxied http://upstream.invalid/final");
    const basic = `Basic ${Buffer.from("u@x:p:w").toString("base64")}`;
    assert.deepEqual(proxy.seen, [
      `GET http://upstream.invalid/moved auth=${basic}`,
      `GET http://upstream.invalid/final auth=${basic}`,
    ]);

    const manual = await fetcher("http://upstream.invalid/moved", {
      redirect: "manual",
      timeoutMs: 5_000,
    });
    assert.equal(manual.status, 302);
    assert.equal(manual.headers.location, "/final");
  });

  it("goes direct for loopback and NO_PROXY hosts", async () => {
    proxy.seen.length = 0;
    const fetcher = createHttpFetcher({ proxy: proxy.url, env: { NO_PROXY: "upstream.invalid" } });
    // Loopback: the proxy server itself answers as an origin, with a relative path.
    const direct = await fetcher(`${proxy.url}/origin`, { timeoutMs: 5_000 });
    assert.equal(Buffer.from(direct.body).toString("utf8"), "proxied /origin");
    await assert.rejects(fetcher("http://upstream.invalid/x", { timeoutMs: 5_000 }));
    assert.deepEqual(proxy.seen, ["GET /origin auth="]);
  });

  it("routes release lookups through POB2_PROXY (HTTPS via CONNECT)", async () => {
    proxy.seen.length = 0;
    const tag = await latestReleaseTag({ env: { POB2_PROXY: proxy.url }, timeoutMs: 5_000 });
    assert.equal(tag, null);
    assert.deepEqual(proxy.seen, ["CONNECT raw.githubusercontent.com:443"]);
  });
});
