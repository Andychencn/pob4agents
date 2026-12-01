// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSkeletonUpdater } from "@pob4agents/updater";

describe("@pob4agents/updater", () => {
  it("inspects local SSOT assets in offline mode", async () => {
    const updater = createSkeletonUpdater();
    const offline = await updater.checkForUpdates({ offline: true });
    assert.equal(offline.ok, true);
    if (offline.ok) {
      assert.equal(offline.value.upToDate, true);
      assert.equal(offline.value.localAssets.source, "repo-ssot");
    }

    const remote = await updater.checkForUpdates({ offline: false });
    assert.equal(remote.ok, false);
    if (!remote.ok) {
      assert.equal(remote.error.code, "POE2-NOT-IMPLEMENTED");
    }
  });
});
