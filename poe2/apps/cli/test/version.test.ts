// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { CLI_VERSION } from "@pob4agents/pob2-cli";
import { PACKAGE_VERSION } from "@pob4agents/updater";

// dist/test/ -> apps/cli/ -> poe2/
const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const POE2_ROOT = path.resolve(CLI_ROOT, "..", "..");

function readPackageVersion(): string {
  const pkg: unknown = JSON.parse(fs.readFileSync(path.join(CLI_ROOT, "package.json"), "utf8"));
  const version: unknown =
    typeof pkg === "object" && pkg !== null ? Reflect.get(pkg, "version") : undefined;
  assert.equal(typeof version, "string", "apps/cli/package.json must declare a string version");
  if (typeof version !== "string" || version.trim().length === 0) {
    assert.fail("apps/cli/package.json version must be non-empty");
  }
  return version;
}

describe("CLI version", () => {
  // The daemon handshake replaces a daemon whose cli_version differs, so a
  // release must change CLI_VERSION; tie it to the versions a release bumps.
  it("matches the package version and the release version", () => {
    const pkgVersion = readPackageVersion();
    assert.equal(pkgVersion, CLI_VERSION);
    // release-poe2.yml refuses a tag unless these three agree.
    assert.equal(PACKAGE_VERSION, CLI_VERSION);
  });

  // release-poe2.yml prepare parses source literals directly via these regexes
  // (and PRs touching version.ts / constants.ts skip the release dry-run matrix),
  // so verify the exact source format on every unit test run.
  it("keeps version source literals parseable by the release-poe2.yml prepare contract", () => {
    const pkgVersion = readPackageVersion();
    const cliSrc = fs.readFileSync(path.join(CLI_ROOT, "src", "version.ts"), "utf8");
    const updSrc = fs.readFileSync(
      path.join(POE2_ROOT, "packages", "updater", "src", "constants.ts"),
      "utf8",
    );

    const cliMatch = /CLI_VERSION\s*=\s*"([^"]+)"/.exec(cliSrc);
    const cliLiteral = cliMatch?.[1];
    assert.ok(
      cliLiteral !== undefined && cliLiteral.length > 0,
      'apps/cli/src/version.ts must match /CLI_VERSION\\s*=\\s*"([^"]+)"/',
    );
    assert.equal(cliLiteral, pkgVersion);

    const updMatch = /PACKAGE_VERSION\s*=\s*"([^"]+)"/.exec(updSrc);
    const updLiteral = updMatch?.[1];
    assert.ok(
      updLiteral !== undefined && updLiteral.length > 0,
      'packages/updater/src/constants.ts must match /PACKAGE_VERSION\\s*=\\s*"([^"]+)"/',
    );
    assert.equal(updLiteral, pkgVersion);
  });
});
