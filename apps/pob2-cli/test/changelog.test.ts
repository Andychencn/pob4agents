import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  CHANGELOG_BEGIN_MARKER,
  CHANGELOG_END_MARKER,
  type ChangelogPayload,
} from "@pob4agents/core";
import {
  CHANGELOG_SEEN_FILENAME,
  consumeStartupChangelogNotice,
  readSeenVersion,
  resolveRuntimeDir,
  runCli,
  shouldRunStartupChangelogNotice,
  writeSeenVersion,
} from "@pob4agents/pob2-cli";
import { createSuccessEnvelopeSchema } from "@pob4agents/schema";
import { z } from "zod";

const FIXTURE_CHANGELOG = `# PoE2 Changelog

## poe2-v0.1.3

### 中文
静默小补丁 0.1.3。

### English
Silent patch 0.1.3.

## poe2-v0.1.2
<!-- announce -->

### 中文
重大更新 0.1.2：新增构筑对比与碑牌查价。

### English
Major update 0.1.2: added build comparison and tablet pricing.

## poe2-v0.1.1

### 中文
静默修复 0.1.1。

### English
Silent fix 0.1.1.

## poe2-v0.1.0
<!-- announce -->

### 中文
初始版本 0.1.0。

### English
Initial release 0.1.0.
`;

const ChangelogPayloadSchema = z.object({
  installed: z.string(),
  since: z.string().nullable(),
  lang: z.enum(["zh-CN", "zh-TW", "en"]),
  announcedOnly: z.boolean(),
  versions: z.array(z.string()),
  notes: z.array(
    z.object({
      version: z.string(),
      announced: z.boolean(),
      text: z.string(),
    }),
  ),
  text: z.string(),
  truncated: z.boolean(),
  releasesUrl: z.string(),
});

const ChangelogSuccessEnvelopeSchema = createSuccessEnvelopeSchema(ChangelogPayloadSchema);

interface TempSandbox {
  readonly rootDir: string;
  readonly runtimeDir: string;
  readonly assetsDir: string;
  readonly env: Readonly<NodeJS.ProcessEnv>;
  cleanup(): void;
}

function createSandbox(changelogMarkdown?: string): TempSandbox {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-changelog-test-"));
  const runtimeDir = path.join(rootDir, "runtime");
  const assetsDir = path.join(rootDir, "assets");
  const luaDir = path.join(assetsDir, "lua");
  const dataDir = path.join(assetsDir, "data");
  fs.mkdirSync(luaDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(luaDir, "headless_runner.lua"), "-- stub\n", "utf8");
  fs.writeFileSync(path.join(dataDir, "mechanics_facts.json"), "{}\n", "utf8");
  fs.writeFileSync(path.join(dataDir, "modsview_weights.json.gz"), "stub", "utf8");
  if (changelogMarkdown !== undefined) {
    fs.writeFileSync(path.join(dataDir, "CHANGELOG.md"), changelogMarkdown, "utf8");
  }

  const env: NodeJS.ProcessEnv = {
    POB2_RUNTIME_DIR: runtimeDir,
    POB2_ASSETS_DIR: assetsDir,
  };

  return {
    rootDir,
    runtimeDir,
    assetsDir,
    env,
    cleanup() {
      fs.rmSync(rootDir, { recursive: true, force: true });
    },
  };
}

function captureCli(
  argv: readonly string[],
  env: Readonly<NodeJS.ProcessEnv>,
  version?: string,
): { readonly code: number; readonly stdout: string; readonly stderr: string } {
  let stdout = "";
  let stderr = "";
  const code = runCli(
    argv,
    {
      stdout: (chunk) => {
        stdout += chunk;
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
    },
    { env, version },
  );
  return { code, stdout, stderr };
}

describe("@pob4agents/pob2-cli changelog and startup watermark", () => {
  it("resolves runtime dir from env override and platform defaults", () => {
    const sandbox = createSandbox();
    try {
      const explicitDir = path.join(sandbox.rootDir, "custom-runtime");
      assert.equal(resolveRuntimeDir({ POB2_RUNTIME_DIR: explicitDir }), path.resolve(explicitDir));

      const fakeLocalAppData = path.join(sandbox.rootDir, "local-app-data");
      const fakeHome = path.join(sandbox.rootDir, "user-home");
      assert.equal(
        resolveRuntimeDir({ LOCALAPPDATA: fakeLocalAppData }, "win32", fakeHome),
        path.join(fakeLocalAppData, "pob24agents"),
      );
      assert.equal(
        resolveRuntimeDir({}, "linux", fakeHome),
        path.join(fakeHome, ".local", "share", "pob24agents"),
      );
    } finally {
      sandbox.cleanup();
    }
  });

  it("fresh install seeds watermark silently without printing release notes", () => {
    const sandbox = createSandbox(FIXTURE_CHANGELOG);
    try {
      assert.equal(readSeenVersion(sandbox.runtimeDir), null);
      const res = captureCli(["assets"], sandbox.env, "0.1.2");
      assert.equal(res.code, 0);
      assert.equal(res.stdout.includes(CHANGELOG_BEGIN_MARKER), false);
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.2");
    } finally {
      sandbox.cleanup();
    }
  });

  it("same version stays silent on fast path without reading CHANGELOG.md", () => {
    const sandbox = createSandbox(FIXTURE_CHANGELOG);
    try {
      writeSeenVersion(sandbox.runtimeDir, "0.1.2");
      const brokenAssetsEnv: NodeJS.ProcessEnv = {
        POB2_RUNTIME_DIR: sandbox.runtimeDir,
        POB2_ASSETS_DIR: path.join(sandbox.rootDir, "does-not-exist"),
      };
      const notice = consumeStartupChangelogNotice({
        currentVersion: "0.1.2",
        env: brokenAssetsEnv,
      });
      assert.equal(notice, null);
    } finally {
      sandbox.cleanup();
    }
  });

  it("silent patch upgrade 0.1.0 -> 0.1.1 advances watermark silently", () => {
    const sandbox = createSandbox(FIXTURE_CHANGELOG);
    try {
      writeSeenVersion(sandbox.runtimeDir, "0.1.0");
      const res = captureCli(["assets"], sandbox.env, "0.1.1");
      assert.equal(res.code, 0);
      assert.equal(res.stdout.includes(CHANGELOG_BEGIN_MARKER), false);
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.1");
    } finally {
      sandbox.cleanup();
    }
  });

  it("announced upgrade 0.1.0 -> 0.1.2 prints once on non-JSON command then stays silent", () => {
    const sandbox = createSandbox(FIXTURE_CHANGELOG);
    try {
      writeSeenVersion(sandbox.runtimeDir, "0.1.0");
      const first = captureCli(["assets"], sandbox.env, "0.1.2");
      assert.equal(first.code, 0);
      assert.ok(first.stdout.includes(CHANGELOG_BEGIN_MARKER));
      assert.ok(first.stdout.includes(CHANGELOG_END_MARKER));
      assert.ok(first.stdout.includes("重大更新 0.1.2"));
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.2");

      const second = captureCli(["assets"], sandbox.env, "0.1.2");
      assert.equal(second.code, 0);
      assert.equal(second.stdout.includes(CHANGELOG_BEGIN_MARKER), false);
    } finally {
      sandbox.cleanup();
    }
  });

  it("skips watermark on --json and excluded commands without advancing it", () => {
    const sandbox = createSandbox(FIXTURE_CHANGELOG);
    try {
      writeSeenVersion(sandbox.runtimeDir, "0.1.0");

      const jsonRun = captureCli(["assets", "--json"], sandbox.env, "0.1.2");
      assert.equal(jsonRun.code, 0);
      const parsedJson: unknown = JSON.parse(jsonRun.stdout);
      assert.ok(
        typeof parsedJson === "object" &&
          parsedJson !== null &&
          "ok" in parsedJson &&
          parsedJson.ok === true,
      );
      assert.equal(jsonRun.stdout.includes(CHANGELOG_BEGIN_MARKER), false);
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.0");

      const clRes = captureCli(["changelog"], sandbox.env, "0.1.2");
      assert.equal(clRes.code, 0);
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.0");

      for (const excluded of [
        ["--help"],
        ["--version"],
        ["assets", "--quiet"],
        ["assets", "--compact"],
        ["assets", "-o", "out.txt"],
        ["assets", "--out", "out.txt"],
        ["assets", "--out=out.txt"],
      ]) {
        const res = captureCli(excluded, sandbox.env, "0.1.2");
        assert.equal(res.code, 0);
        assert.equal(res.stdout.includes(CHANGELOG_BEGIN_MARKER), false);
        assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.0");
      }

      for (const cmd of ["export", "import", "save"]) {
        assert.equal(shouldRunStartupChangelogNotice(cmd, [cmd], 0), false);
      }
      assert.equal(shouldRunStartupChangelogNotice("assets", ["assets", "--compact"], 0), false);
      assert.equal(shouldRunStartupChangelogNotice("assets", ["assets", "-o", "x"], 0), false);
      assert.equal(shouldRunStartupChangelogNotice("assets", ["assets", "--out=x"], 0), false);

      const nextNonJson = captureCli(["assets"], sandbox.env, "0.1.2");
      assert.equal(nextNonJson.code, 0);
      assert.ok(nextNonJson.stdout.includes(CHANGELOG_BEGIN_MARKER));
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.2");
    } finally {
      sandbox.cleanup();
    }
  });

  it("does not advance watermark when bundled CHANGELOG.md is missing on disk", () => {
    const sandbox = createSandbox();
    try {
      writeSeenVersion(sandbox.runtimeDir, "0.1.0");
      const first = captureCli(["assets"], sandbox.env, "0.1.2");
      assert.equal(first.code, 0);
      assert.equal(first.stdout.includes(CHANGELOG_BEGIN_MARKER), false);
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.0");

      fs.writeFileSync(
        path.join(sandbox.assetsDir, "data", "CHANGELOG.md"),
        FIXTURE_CHANGELOG,
        "utf8",
      );
      const second = captureCli(["assets"], sandbox.env, "0.1.2");
      assert.equal(second.code, 0);
      assert.ok(second.stdout.includes(CHANGELOG_BEGIN_MARKER));
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.2");
    } finally {
      sandbox.cleanup();
    }
  });

  it("suppresses startup notice when POB2_NO_CHANGELOG_NOTICE is truthy", () => {
    const sandbox = createSandbox(FIXTURE_CHANGELOG);
    try {
      writeSeenVersion(sandbox.runtimeDir, "0.1.0");
      for (const flag of ["1", "true", "yes", "TRUE"]) {
        const env: NodeJS.ProcessEnv = {
          ...sandbox.env,
          POB2_NO_CHANGELOG_NOTICE: flag,
        };
        const res = captureCli(["assets"], env, "0.1.2");
        assert.equal(res.code, 0);
        assert.equal(res.stdout.includes(CHANGELOG_BEGIN_MARKER), false);
        assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.0");
      }
    } finally {
      sandbox.cleanup();
    }
  });

  it("supports pob2 changelog flags including --since, --announced-only, --mark-seen, and --json", () => {
    const sandbox = createSandbox(FIXTURE_CHANGELOG);
    try {
      const plain = captureCli(
        ["changelog", "--since", "0.1.0", "--announced-only", "--lang", "en"],
        sandbox.env,
        "0.1.3",
      );
      assert.equal(plain.code, 0);
      assert.ok(plain.stdout.includes(CHANGELOG_BEGIN_MARKER));
      assert.ok(plain.stdout.includes("Major update 0.1.2"));
      assert.equal(plain.stdout.includes("Silent patch 0.1.3"), false);
      assert.equal(readSeenVersion(sandbox.runtimeDir), null);

      const jsonRes = captureCli(
        [
          "changelog",
          "--since",
          "0.1.0",
          "--announced-only",
          "--mark-seen",
          "--lang",
          "en",
          "--json",
        ],
        sandbox.env,
        "0.1.3",
      );
      assert.equal(jsonRes.code, 0);
      const envelope = ChangelogSuccessEnvelopeSchema.parse(JSON.parse(jsonRes.stdout));
      const data: ChangelogPayload = envelope.data;
      assert.equal(envelope.ok, true);
      assert.equal(envelope.meta.command, "changelog");
      assert.equal(data.installed, "0.1.3");
      assert.equal(data.since, "0.1.0");
      assert.equal(data.lang, "en");
      assert.equal(data.announcedOnly, true);
      assert.deepEqual(data.versions, ["0.1.2"]);
      assert.equal(readSeenVersion(sandbox.runtimeDir), "0.1.3");
      assert.equal(
        fs.readFileSync(path.join(sandbox.runtimeDir, CHANGELOG_SEEN_FILENAME), "utf8").trim(),
        "0.1.3",
      );
    } finally {
      sandbox.cleanup();
    }
  });

  it("returns empty release notes gracefully when CHANGELOG.md is absent on disk", () => {
    const sandbox = createSandbox();
    try {
      const res = captureCli(["changelog", "--json"], sandbox.env, "0.1.0");
      assert.equal(res.code, 0);
      const envelope = ChangelogSuccessEnvelopeSchema.parse(JSON.parse(res.stdout));
      assert.deepEqual(envelope.data.versions, []);
      assert.equal(envelope.data.text, "");
    } finally {
      sandbox.cleanup();
    }
  });
});
