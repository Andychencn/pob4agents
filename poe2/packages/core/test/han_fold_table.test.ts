// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { HAN_FOLD_MAP } from "@pob4agents/core";

// dist/test/ -> packages/core -> packages -> poe2
const ASSET = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
  "assets/data/han_fold.json",
);

describe("han fold table", () => {
  it("equals poe2/assets/data/han_fold.json, which the oracle and the Lua side read", () => {
    const raw: unknown = JSON.parse(fs.readFileSync(ASSET, "utf8"));
    assert.ok(typeof raw === "object" && raw !== null);
    const entries: unknown = Reflect.get(raw, "entries");
    assert.ok(typeof entries === "object" && entries !== null);
    const fromAsset = new Map<string, string>();
    for (const [trad, simp] of Object.entries(entries)) {
      assert.equal(typeof simp, "string", trad);
      fromAsset.set(trad, String(simp));
    }
    assert.ok(fromAsset.size > 2000);
    assert.deepEqual(new Map([...HAN_FOLD_MAP].sort()), new Map([...fromAsset].sort()));
  });
});
