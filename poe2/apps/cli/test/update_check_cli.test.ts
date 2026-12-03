// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { isRecord, RELEASES_URL } from "@pob4agents/core";
import { CLI_VERSION, type CliRunOptions, runCli } from "@pob4agents/pob2-cli";
import type { HttpFetcher } from "@pob4agents/updater";

const CHANNEL_JSON_URL_RE = /\/bucket\/pob2\.json$/;

interface Captured {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function manifestFetcher(payload: string, seenUrls: string[] = []): HttpFetcher {
  return async (url) => {
    seenUrls.push(url);
    return {
      status: 200,
      url,
      headers: {},
      body: Buffer.from(payload, "utf8"),
    };
  };
}

function record(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  assert.ok(isRecord(parsed), `Expected a JSON object, got: ${raw.slice(0, 200)}`);
  return parsed;
}

function cliSection(envelope: Record<string, unknown>): Record<string, unknown> {
  const cli = envelope.cli;
  assert.ok(isRecord(cli), `Expected a 'cli' object, got: ${JSON.stringify(envelope)}`);
  return cli;
}

describe("pob2 update --check --cli", () => {
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-cli-release-"));
  after(() => {
    fs.rmSync(runtimeDir, { recursive: true, force: true });
  });
  const baseOptions: CliRunOptions = {
    env: { POB2_RUNTIME_DIR: runtimeDir, POB2_NO_CHANGELOG_NOTICE: "1" },
  };

  const capture = async (
    argv: readonly string[],
    options: CliRunOptions = {},
  ): Promise<Captured> => {
    let stdout = "";
    let stderr = "";
    const merged: CliRunOptions = {
      ...baseOptions,
      ...options,
      env: { ...baseOptions.env, ...(options.env ?? {}) },
    };
    const code = await runCli(
      argv,
      {
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      },
      merged,
    );
    return { code, stdout, stderr };
  };

  it("reports a newer release from the bucket manifest and exits 0", async () => {
    // Pinned so the assertion still holds once CLI_VERSION overtakes the fixture.
    const current = "0.1.0";
    const seenUrls: string[] = [];
    const fetcher = manifestFetcher('{"version": "0.1.1"}', seenUrls);

    const json = await capture(["update", "--check", "--cli", "--json"], {
      fetcher,
      version: current,
    });
    assert.equal(json.code, 0, json.stdout + json.stderr);
    const envelope = record(json.stdout);
    assert.equal(envelope.ok, true);
    assert.deepEqual(cliSection(envelope), {
      current,
      latest: "0.1.1",
      upToDate: false,
      releasesUrl: RELEASES_URL,
    });
    assert.equal(seenUrls.length, 1);
    assert.match(seenUrls[0] ?? "", CHANNEL_JSON_URL_RE);

    const human = await capture(["update", "--check", "--cli"], { fetcher, version: current });
    assert.equal(human.code, 0, human.stdout + human.stderr);
    assert.equal(
      human.stdout.trim(),
      `pob2 ${current}: newer release 0.1.1 available — ${RELEASES_URL}/tag/poe2-v0.1.1`,
    );
  });

  it("reports the installed version as up to date", async () => {
    const fetcher = manifestFetcher(JSON.stringify({ version: CLI_VERSION }));

    const json = await capture(["update", "--check", "--cli", "--json"], { fetcher });
    assert.equal(json.code, 0, json.stdout + json.stderr);
    assert.deepEqual(cliSection(record(json.stdout)), {
      current: CLI_VERSION,
      latest: CLI_VERSION,
      upToDate: true,
      releasesUrl: RELEASES_URL,
    });

    const human = await capture(["update", "--check", "--cli"], { fetcher });
    assert.equal(human.code, 0, human.stdout + human.stderr);
    assert.equal(human.stdout.trim(), `pob2 ${CLI_VERSION} is up to date (latest ${CLI_VERSION}).`);
  });

  it("skips the network under --offline and POB2_OFFLINE=1", async () => {
    let fetchCount = 0;
    const fetcher: HttpFetcher = async () => {
      fetchCount += 1;
      throw new Error("offline check must not reach the network");
    };

    for (const argv of [
      ["update", "--check", "--cli", "--offline", "--json"],
      ["update", "--check", "--cli", "--json"],
    ]) {
      const json = await capture(argv, {
        fetcher,
        ...(argv.includes("--offline") ? {} : { env: { POB2_OFFLINE: "1" } }),
      });
      assert.equal(json.code, 0, json.stdout + json.stderr);
      const envelope = record(json.stdout);
      assert.equal(envelope.offline, true);
      assert.deepEqual(cliSection(envelope), {
        current: CLI_VERSION,
        latest: null,
        upToDate: null,
        releasesUrl: RELEASES_URL,
      });
    }
    assert.equal(fetchCount, 0);

    const human = await capture(["update", "--check", "--cli", "--offline"], { fetcher });
    assert.equal(human.code, 0, human.stdout + human.stderr);
    assert.equal(human.stdout.trim(), `pob2 ${CLI_VERSION}: release check skipped (offline).`);
  });

  it("leaves the release unresolved on a fetch failure or an unusable manifest", async () => {
    const httpError: HttpFetcher = async (url) => ({
      status: 503,
      url,
      headers: {},
      body: new Uint8Array(),
    });
    const thrown: HttpFetcher = async () => {
      throw new Error("connection reset");
    };
    for (const fetcher of [
      httpError,
      thrown,
      manifestFetcher('{"version": "nightly"}'),
      manifestFetcher("not json"),
    ]) {
      const json = await capture(["update", "--check", "--cli", "--json"], { fetcher });
      assert.equal(json.code, 0, json.stdout + json.stderr);
      const envelope = record(json.stdout);
      assert.equal(Object.hasOwn(envelope, "offline"), false);
      assert.deepEqual(cliSection(envelope), {
        current: CLI_VERSION,
        latest: null,
        upToDate: null,
        releasesUrl: RELEASES_URL,
      });
    }

    const human = await capture(["update", "--check", "--cli"], { fetcher: thrown });
    assert.equal(human.code, 0, human.stdout + human.stderr);
    assert.equal(
      human.stdout.trim(),
      `pob2 ${CLI_VERSION}: latest release unresolved (release check failed).`,
    );
  });

  it("rejects --cli without --check", async () => {
    const json = await capture(["update", "--cli", "--json"], {
      fetcher: manifestFetcher(JSON.stringify({ version: "0.1.1" })),
    });
    assert.equal(json.code, 1, json.stdout + json.stderr);
    const envelope = record(json.stdout);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.code, "POE2-INVALID-ARGS");
    assert.match(String(envelope.error), /--check/);

    const human = await capture(["update", "--cli"]);
    assert.equal(human.code, 1);
    assert.match(human.stderr, /--check/);
  });

  it("writes nothing to the runtime dir", async () => {
    const json = await capture(["update", "--check", "--cli", "--json"], {
      fetcher: manifestFetcher(JSON.stringify({ version: "0.1.1" })),
    });
    assert.equal(json.code, 0, json.stdout + json.stderr);
    assert.deepEqual(fs.readdirSync(runtimeDir), []);
  });
});
