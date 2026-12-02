// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { AppError } from "@pob4agents/core";
import {
  buildEngineLaunchSpec,
  buildWinCommandLine,
  isValidEngineDir,
  locatePoe2Assets,
  quoteWinArg,
  resolvePinnedLuajitBinary,
  runLuaHostCli,
  toPosixPath,
} from "@pob4agents/lua-bridge";

describe("@pob4agents/lua-bridge", () => {
  it("locates real PoE2 SSOT lua/ and data/ directories in the monorepo", () => {
    const assets = locatePoe2Assets({ env: {} });
    assert.equal(assets.source, "repo-ssot");
    assert.equal(fs.existsSync(assets.headlessRunnerPath), true);
    assert.equal(fs.existsSync(assets.mechanicsFactsPath), true);
    assert.equal(fs.existsSync(assets.weightsPath), true);
    assert.match(toPosixPath(assets.assetsRoot), /\/assets$/);
  });

  it("supports POB2_ASSETS_DIR override and fails cleanly on missing assets", () => {
    const real = locatePoe2Assets({ env: {} });
    const viaEnv = locatePoe2Assets({ env: { POB2_ASSETS_DIR: real.assetsRoot } });
    assert.equal(viaEnv.source, "env");
    assert.equal(viaEnv.headlessRunnerPath, real.headlessRunnerPath);

    const missingDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-missing-assets-"));
    try {
      assert.throws(
        () => locatePoe2Assets({ assetsDir: missingDir, env: {} }),
        (err: unknown) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.code, "POE2-ASSET-NOT-FOUND");
          assert.match(err.hint ?? "", /assets\/ssot\//);
          assert.doesNotMatch(err.hint ?? "", /monorepo checkout/i);
          return true;
        },
      );
    } finally {
      fs.rmSync(missingDir, { recursive: true, force: true });
    }
  });

  it("ignores POB2_DATA_DIR and POB2_LUA_DIR (engine Data/ meaning) when locating assets", () => {
    const real = locatePoe2Assets({ env: {} });
    const engineData = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-engine-data-"));
    try {
      const assets = locatePoe2Assets({
        env: { POB2_DATA_DIR: engineData, POB2_LUA_DIR: engineData },
      });
      assert.equal(assets.source, real.source);
      assert.equal(assets.dataDir, real.dataDir);
      assert.equal(assets.luaDir, real.luaDir);
    } finally {
      fs.rmSync(engineData, { recursive: true, force: true });
    }
  });

  it("discovers packaged SEA assets/ssot/ alongside execPath (and sibling ../assets/ssot/) before monorepo walk", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-packaged-ssot-"));
    try {
      const seaBin = path.join(tmpRoot, "dist", "pob2.exe");
      const ssotDir = path.join(tmpRoot, "dist", "assets", "ssot");
      fs.mkdirSync(path.join(ssotDir, "lua"), { recursive: true });
      fs.mkdirSync(path.join(ssotDir, "data"), { recursive: true });
      fs.writeFileSync(path.join(ssotDir, "lua", "headless_runner.lua"), "-- mock\n", "utf8");
      fs.writeFileSync(path.join(ssotDir, "data", "mechanics_facts.json"), "[]", "utf8");
      fs.writeFileSync(path.join(ssotDir, "data", "modsview_weights.json.gz"), "", "utf8");

      const direct = locatePoe2Assets({ execPath: seaBin, env: {} });
      assert.equal(direct.source, "packaged-ssot");
      assert.equal(direct.assetsRoot, ssotDir);

      // Also resolves sibling ../assets/ssot/ when binary sits under bin/pob2.exe
      const nestedBin = path.join(tmpRoot, "dist", "bin", "pob2.exe");
      const sibling = locatePoe2Assets({ execPath: nestedBin, env: {} });
      assert.equal(sibling.source, "packaged-ssot");
      assert.equal(sibling.assetsRoot, ssotDir);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("quotes Windows CLI arguments according to CommandLineToArgvW rules", () => {
    assert.equal(quoteWinArg(""), '""');
    assert.equal(quoteWinArg("plain"), "plain");
    assert.equal(quoteWinArg("two words"), '"two words"');
    assert.equal(quoteWinArg('say "hi"'), '"say \\"hi\\""');
    assert.equal(quoteWinArg("dir\\path with space\\"), '"dir\\path with space\\\\"');
    assert.equal(buildWinCommandLine("pob2.exe", ["_lua-host", "a b"]), 'pob2.exe _lua-host "a b"');
  });

  it("returns usage exit code 2 when _lua-host is called without args", () => {
    assert.equal(runLuaHostCli([]), 2);
  });

  it("discovers bundled POSIX SEA runtime/bin/luajit and wires LUA_CPATH", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-posix-sea-rt-"));
    try {
      const seaBin = path.join(tmpRoot, "sea", "pob2");
      const rtBinDir = path.join(tmpRoot, "sea", "runtime", "bin");
      const engDir = path.join(tmpRoot, "engine");
      fs.mkdirSync(rtBinDir, { recursive: true });
      fs.mkdirSync(path.join(engDir, "PoE2"), { recursive: true });
      fs.mkdirSync(path.join(engDir, "Data", "bridge"), { recursive: true });
      fs.writeFileSync(path.join(rtBinDir, "luajit"), "#!/bin/sh\n", "utf8");
      fs.writeFileSync(path.join(rtBinDir, "lua-utf8.so"), "so", "utf8");
      fs.writeFileSync(path.join(engDir, "PoE2", "Launch.lua"), "-- launch\n", "utf8");
      fs.writeFileSync(path.join(engDir, "Data", "bridge", "bridge.lua"), "-- bridge\n", "utf8");

      const found = resolvePinnedLuajitBinary(engDir, {}, seaBin);
      assert.equal(found, path.join(rtBinDir, "luajit"));
      assert.equal(
        isValidEngineDir(engDir, { platform: "linux", env: {}, execPath: seaBin }),
        true,
      );

      const assets = locatePoe2Assets({ env: {} });
      const spec = buildEngineLaunchSpec({
        engineDir: engDir,
        runtimeDir: path.join(tmpRoot, "rt"),
        assetsDir: assets.assetsRoot,
        platform: "linux",
        env: {},
        execPath: seaBin,
      });
      assert.equal(spec.backend, "posix-pinned-luajit");
      assert.equal(spec.exe, path.join(rtBinDir, "luajit"));
      assert.equal(spec.env.LUA_CPATH, `${toPosixPath(rtBinDir)}/?.so;;`);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
