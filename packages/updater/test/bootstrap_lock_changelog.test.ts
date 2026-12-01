import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { CHANGELOG_BEGIN_MARKER, CHANGELOG_END_MARKER, parseChangelog } from "@pob4agents/core";
import {
  assetUrl,
  BACKUP_DIRNAME,
  bootstrapEngine,
  checkAndApplyUpdates,
  checkPosixRuntimeHealth,
  consumeStartupChangelogNotice,
  currentLang,
  EngineBusyError,
  getActiveLang,
  type HttpFetcher,
  LOCK_FILENAME,
  latestReleaseTag,
  POB2_CHANNEL_JSON_URL,
  POB2_GITCODE_CHANNEL_JSON_URL,
  POB2_GITCODE_DOWNLOAD_BASE,
  POB2_MANIFEST_URL,
  POSIX_RUNTIME_STAMP,
  readChangelogSeen,
  recoverIdleEngine,
  rewriteGithubUrl,
  runtimePin,
  STATE_DEGRADED_ROLLBACK,
  STATE_UP_TO_DATE,
  STATE_UPDATED,
  setActiveLang,
  verifyPobSha1,
  withEngineUpdateLock,
} from "@pob4agents/updater";

function sha1(content: string): string {
  return crypto.createHash("sha1").update(Buffer.from(content, "utf8")).digest("hex");
}

function makeManifestXml(version: string, files: Record<string, string>): string {
  const fileTags = Object.entries(files)
    .map(([name, body]) => `<File name="${name}" part="program" sha1="${sha1(body)}"/>`)
    .join("\n  ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<PoBVersion>
  <Version number="${version}" branch="master" platform="win32"/>
  <Source part="program" url="https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/{branch}/src/"/>
  ${fileTags}
</PoBVersion>`;
}

describe("@pob4agents/updater Releases, Mirrors, Bootstrap, Incremental SHA-1 & Lock", () => {
  it("supports bucket/pob2.json discovery, GitCode source, and mirror without double-rewriting GitCode", async () => {
    const env: NodeJS.ProcessEnv = {
      POB2_SOURCE: "gitcode",
      POB2_GITHUB_MIRROR: "https://gh-proxy.example///",
    };
    const seen: string[] = [];
    const fetcher: HttpFetcher = async (url) => {
      seen.push(url);
      assert.equal(url.startsWith("https://gh-proxy.example/"), false);
      if (url === POB2_GITCODE_CHANNEL_JSON_URL) {
        return {
          status: 200,
          url,
          headers: {},
          body: Buffer.from(JSON.stringify({ version: "0.3.0" }), "utf8"),
        };
      }
      return { status: 404, url, headers: {}, body: new Uint8Array() };
    };

    const tag = await latestReleaseTag({ fetcher, env });
    assert.equal(tag, "poe2-v0.3.0");
    assert.equal(
      assetUrl("poe2-v0.3.0", "app.zip", { env }),
      `${POB2_GITCODE_DOWNLOAD_BASE}/poe2-v0.3.0/app.zip`,
    );
    assert.deepEqual(seen, [POB2_GITCODE_CHANNEL_JSON_URL]);

    // GitHub URLs are rewritten by POB2_GITHUB_MIRROR
    assert.equal(
      rewriteGithubUrl(POB2_CHANNEL_JSON_URL, undefined, env),
      `https://gh-proxy.example/${POB2_CHANNEL_JSON_URL}`,
    );
  });

  it("supports --from-dir offline/airgapped install (excluding pob-zh.exe) and incremental SHA-1 updates + rollback", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-updater-flow-"));
    try {
      // 1. Seed dir with slim files + unwanted pob-zh.exe
      const seedDir = path.join(tmpRoot, "seed");
      fs.mkdirSync(path.join(seedDir, "PoE2"), { recursive: true });
      fs.mkdirSync(path.join(seedDir, "Data", "bridge"), { recursive: true });
      fs.writeFileSync(path.join(seedDir, "PoE2", "Launch.lua"), "-- v1 launch\n", "utf8");
      fs.writeFileSync(path.join(seedDir, "PoE2", "lua51.dll"), "MZ", "utf8");
      fs.writeFileSync(path.join(seedDir, "PoE2", "zlib1.dll"), "MZ", "utf8");
      fs.writeFileSync(path.join(seedDir, "PoE2", "pob-zh.exe"), "SHOULD_NOT_COPY", "utf8");
      fs.writeFileSync(path.join(seedDir, "Data", "bridge", "bridge.lua"), "-- bridge\n", "utf8");

      const rtDir = path.join(tmpRoot, "rt");
      const engDir = path.join(rtDir, "engine");
      const offlineSnap = await bootstrapEngine({
        targetDir: engDir,
        runtimeDir: rtDir,
        fromDir: seedDir,
        platform: "win32",
        env: {},
        probeFn: async () => ({ ok: true, pobVersion: "0.23.1" }),
      });
      assert.equal(offlineSnap.state, STATE_UPDATED);
      assert.equal(offlineSnap.source, "offline-seed");
      assert.equal(fs.existsSync(path.join(engDir, "PoE2", "Launch.lua")), true);
      assert.equal(fs.existsSync(path.join(engDir, "PoE2", "pob-zh.exe")), false);

      // Verify SHA-1 LF/CRLF tolerance
      const lfBytes = Buffer.from("line1\nline2\n", "utf8");
      const crlfSha1 = sha1("line1\r\nline2\r\n");
      assert.equal(verifyPobSha1(lfBytes, crlfSha1), true);

      // 2. Online incremental SHA-1 update: updates Launch.lua to v2, verifies ETag & probe
      const v2Launch = "-- v2 launch\n";
      const v2Xml = makeManifestXml("0.23.2", { "Launch.lua": v2Launch });
      const fetchedUrls: string[] = [];
      const incFetcher: HttpFetcher = async (url, init) => {
        fetchedUrls.push(url);
        if (url === POB2_MANIFEST_URL) {
          if (init?.headers?.["If-None-Match"] === '"etag-v2"') {
            return { status: 304, url, headers: { etag: '"etag-v2"' }, body: new Uint8Array() };
          }
          return {
            status: 200,
            url,
            headers: { etag: '"etag-v2"' },
            body: Buffer.from(v2Xml, "utf8"),
          };
        }
        if (url.endsWith("/src/Launch.lua")) {
          return { status: 200, url, headers: {}, body: Buffer.from(v2Launch, "utf8") };
        }
        return { status: 404, url, headers: {}, body: new Uint8Array() };
      };

      const updSnap = await checkAndApplyUpdates({
        engineDir: engDir,
        runtimeDir: rtDir,
        fetcher: incFetcher,
        platform: "win32",
        env: {},
        probeFn: async () => ({ ok: true, pobVersion: "0.23.2" }),
      });
      assert.equal(updSnap.state, STATE_UPDATED);
      assert.equal(updSnap.localPobVersion, "0.23.2");
      assert.equal(fs.readFileSync(path.join(engDir, "PoE2", "Launch.lua"), "utf8"), v2Launch);

      // Second check sends If-None-Match and receives 304 up_to_date
      const noChangeSnap = await checkAndApplyUpdates({
        engineDir: engDir,
        runtimeDir: rtDir,
        fetcher: incFetcher,
        platform: "win32",
        env: {},
      });
      assert.equal(noChangeSnap.state, STATE_UP_TO_DATE);
      assert.equal(noChangeSnap.updateAvailable, false);

      // 3. Gate failure rolls back cleanly to v2Launch!
      const v3Launch = "-- broken v3\n";
      const v3Xml = makeManifestXml("0.23.3", { "Launch.lua": v3Launch });
      const badFetcher: HttpFetcher = async (url) => {
        if (url === POB2_MANIFEST_URL) {
          return { status: 200, url, headers: {}, body: Buffer.from(v3Xml, "utf8") };
        }
        if (url.endsWith("/src/Launch.lua")) {
          return { status: 200, url, headers: {}, body: Buffer.from(v3Launch, "utf8") };
        }
        return { status: 404, url, headers: {}, body: new Uint8Array() };
      };
      const rbSnap = await checkAndApplyUpdates({
        engineDir: engDir,
        runtimeDir: rtDir,
        fetcher: badFetcher,
        force: true,
        platform: "win32",
        env: {},
        probeFn: async () => ({ ok: false, error: "gate_result failed" }),
      });
      assert.equal(rbSnap.state, STATE_DEGRADED_ROLLBACK);
      assert.equal(rbSnap.rolledBack, true);
      assert.equal(fs.readFileSync(path.join(engDir, "PoE2", "Launch.lua"), "utf8"), v2Launch);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("enforces cross-process lock, reclaims stale lockfiles, recovers interrupted .bak swaps, and checks POSIX runtime health", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-lock-posix-"));
    try {
      const engDir = path.join(tmpRoot, "engine");
      fs.mkdirSync(engDir, { recursive: true });

      // Active lock held by current PID blocks another lock acquisition
      const lockPath = path.join(engDir, LOCK_FILENAME);
      fs.writeFileSync(
        lockPath,
        JSON.stringify({ pid: process.pid, ts: Date.now() / 1000, token: "other-holder" }),
        "utf8",
      );
      await assert.rejects(() => withEngineUpdateLock(engDir, async () => "nope"), EngineBusyError);

      // Stale lockfile (expired timestamp & dead PID) is reclaimed automatically
      fs.writeFileSync(
        lockPath,
        JSON.stringify({ pid: 99999999, ts: 1, token: "dead-holder" }),
        "utf8",
      );
      const ran = await withEngineUpdateLock(engDir, async () => "acquired", { staleSec: 10 });
      assert.equal(ran, "acquired");
      assert.equal(fs.existsSync(lockPath), false);

      // Interrupted .bak swap recovery
      const bakFile = path.join(engDir, BACKUP_DIRNAME, "PoE2", "Launch.lua");
      fs.mkdirSync(path.dirname(bakFile), { recursive: true });
      fs.writeFileSync(bakFile, "-- original\n", "utf8");
      const restored = recoverIdleEngine(engDir);
      assert.equal(restored, 1);
      assert.equal(
        fs.readFileSync(path.join(engDir, "PoE2", "Launch.lua"), "utf8"),
        "-- original\n",
      );

      // POSIX runtime pin + health check
      const binDir = path.join(engDir, "bin");
      fs.mkdirSync(binDir, { recursive: true });
      fs.writeFileSync(path.join(binDir, "luajit"), "ELF", "utf8");
      fs.writeFileSync(path.join(binDir, "lua-utf8.so"), "SO", "utf8");
      fs.writeFileSync(path.join(engDir, POSIX_RUNTIME_STAMP), `${runtimePin()}\n`, "utf8");
      const health = checkPosixRuntimeHealth(engDir, { platform: "linux", env: {} });
      assert.equal(health.ok, true);
      assert.equal(health.current, true);
      assert.match(health.pin, /2460b3ff93a1c955de3d62cfc825de7d68dc272e/);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("persists locale config and enforces opt-in <!-- announce --> changelog_seen.txt watermark silence rules", () => {
    const tmpRt = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-locale-cl-"));
    try {
      // Locale config persistence
      assert.deepEqual(getActiveLang(tmpRt, {}), { lang: "zh-CN", source: "default" });
      setActiveLang("tw", tmpRt, {});
      assert.deepEqual(getActiveLang(tmpRt, {}), { lang: "zh-TW", source: "config" });
      assert.equal(currentLang(tmpRt, { POB2_LANG: "en" }), "en");

      // Changelog watermark lifecycle
      const entries = parseChangelog(
        [
          "## v0.1.3",
          "### English",
          "- Silent internal patch.",
          "## v0.1.2",
          "<!-- announce -->",
          "### English",
          "- Major new PoE2 feature.",
          "## v0.1.0",
          "<!-- announce -->",
          "### English",
          "- Initial release.",
        ].join("\n"),
      );

      // 1. Fresh install seeds watermark silently
      assert.equal(
        consumeStartupChangelogNotice({
          currentVersion: "0.1.0",
          runtimeDir: tmpRt,
          lang: "en",
          entries,
          env: {},
        }),
        null,
      );
      assert.equal(readChangelogSeen(tmpRt, {}), "0.1.0");

      // 2. Suppressed on --json, background, non-zero exit, and POB2_NO_CHANGELOG_NOTICE=1 (watermark untouched!)
      for (const suppress of [
        { isJson: true },
        { isBackground: true },
        { exitCode: 1 },
        { env: { POB2_NO_CHANGELOG_NOTICE: "1" } },
      ]) {
        assert.equal(
          consumeStartupChangelogNotice({
            currentVersion: "0.1.3",
            runtimeDir: tmpRt,
            lang: "en",
            entries,
            env: {},
            ...suppress,
          }),
          null,
        );
        assert.equal(readChangelogSeen(tmpRt, {}), "0.1.0");
      }

      // 3. Normal text run prints announced v0.1.2 ONCE and advances watermark to 0.1.3
      const notice = consumeStartupChangelogNotice({
        currentVersion: "0.1.3",
        runtimeDir: tmpRt,
        lang: "en",
        entries,
        env: {},
      });
      assert.ok(notice !== null);
      assert.equal(notice.includes(CHANGELOG_BEGIN_MARKER), true);
      assert.equal(notice.includes(CHANGELOG_END_MARKER), true);
      assert.equal(notice.includes("Major new PoE2 feature."), true);
      assert.equal(notice.includes("Silent internal patch."), false);
      assert.equal(readChangelogSeen(tmpRt, {}), "0.1.3");

      // 4. Subsequent run at same version is silent
      assert.equal(
        consumeStartupChangelogNotice({
          currentVersion: "0.1.3",
          runtimeDir: tmpRt,
          lang: "en",
          entries,
          env: {},
        }),
        null,
      );
    } finally {
      fs.rmSync(tmpRt, { recursive: true, force: true });
    }
  });
});
