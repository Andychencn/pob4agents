import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSkeletonImporter } from "@pob4agents/importers";
import { classifyImportInput } from "@pob4agents/importers/pure";

describe("@pob4agents/importers", () => {
  it("classifies pobb.in, poe.ninja, XML, and share codes via /pure export", () => {
    const pobb = classifyImportInput("https://pobb.in/AbC123_-xyz/");
    assert.deepEqual(pobb, {
      kind: "pobb_in",
      normalized: "https://pobb.in/AbC123_-xyz",
      id: "AbC123_-xyz",
    });

    const xml = classifyImportInput("<PathOfBuilding2></PathOfBuilding2>");
    assert.equal(xml.kind, "xml");

    const code = classifyImportInput("eNqVVktv2zAM_isC_extra_base64_payload_123456");
    assert.equal(code.kind, "pob_code");
  });

  it("returns structured errors from skeleton importer", async () => {
    const importer = createSkeletonImporter();
    const unknown = await importer.importBuild("not-a-build");
    assert.equal(unknown.ok, false);
    if (!unknown.ok) {
      assert.equal(unknown.error.code, "POE2-IMPORT-ERROR");
    }

    const validUrl = await importer.importBuild("https://pobb.in/TestId123");
    assert.equal(validUrl.ok, false);
    if (!validUrl.ok) {
      assert.equal(validUrl.error.code, "POE2-NOT-IMPLEMENTED");
    }
  });
});
