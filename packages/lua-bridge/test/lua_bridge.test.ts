import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { AppError } from "@pob4agents/core";
import {
  buildWinCommandLine,
  locatePoe2Assets,
  quoteWinArg,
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
    assert.match(toPosixPath(assets.assetsRoot), /python\/pob2_cli\/src\/pob2_cli$/);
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
          return true;
        },
      );
    } finally {
      fs.rmSync(missingDir, { recursive: true, force: true });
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
});
