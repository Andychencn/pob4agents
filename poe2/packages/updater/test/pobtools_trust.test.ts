// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type HttpFetcher,
  isSignatureVerificationError,
  verifyPobToolsManifest,
  verifyPobToolsSignature,
} from "@pob4agents/updater";
import { makePobToolsTestKeypair } from "./pobtools_test_keys.js";

// The published PobTools-zh v1.8.15 manifest and its `.sig` sidecar, byte for byte.
const REAL_MANIFEST = `${JSON.stringify({
  schema: 1,
  repo: "Hsiung-Shao/PobTools-zh",
  tag: "v1.8.15",
  line: "app",
  version: "1.8.15",
  dataTag: "data-27",
  assets: [
    {
      name: "PobTools-1.8.15.zip",
      size: 51523564,
      sha256: "9d7450ba4b813b407b3d8d85fc990c7885c464b8bdd91bbf002a49bab43f7d90",
    },
    {
      name: "PobTools-update-1.8.15.zip",
      size: 36634808,
      sha256: "c91831a083cd534c4f61b7c4e85022d636c1ee42b40f9f02462799ee441537d5",
    },
    {
      name: "SHA256SUMS-1.8.15.txt",
      size: 978,
      sha256: "cb7c5e03ddcf7aa22e7647d453b0e92dbeac84d117dde4756305c5491241da93",
    },
  ],
})}\n`;
const REAL_SIGNATURE =
  "41d8639af6a65c1ce9cca3853f84c9def04c211918f2cf71ae5e746d8294ff792ad6f1dbeeb79a75ddea233fb147b9ed70b825ee8a2b425be87f0c45af3e16f6\n";

const MANIFEST_URL = "https://example.test/PobTools-manifest-v1.json";

function fetcherWith(sig: string | null): HttpFetcher {
  return async (url) =>
    url === `${MANIFEST_URL}.sig` && sig !== null
      ? { status: 200, url, headers: {}, body: Buffer.from(sig, "utf8") }
      : { status: 404, url, headers: {}, body: new Uint8Array() };
}

function manifestResponse(body: string): Awaited<ReturnType<HttpFetcher>> {
  return { status: 200, url: MANIFEST_URL, headers: {}, body: Buffer.from(body, "utf8") };
}

describe("@pob4agents/updater PobTools-zh manifest trust", () => {
  it("accepts the real PobTools-zh manifest with the pinned keys and rejects any change", () => {
    const body = Buffer.from(REAL_MANIFEST, "utf8");
    assert.equal(verifyPobToolsSignature(body, REAL_SIGNATURE), true);
    assert.equal(
      verifyPobToolsSignature(
        Buffer.from(REAL_MANIFEST.replace("1.8.15", "1.8.16")),
        REAL_SIGNATURE,
      ),
      false,
    );
    assert.equal(verifyPobToolsSignature(body, REAL_SIGNATURE.slice(0, 126)), false);
    assert.equal(
      verifyPobToolsSignature(body, REAL_SIGNATURE, [makePobToolsTestKeypair().publicKeyHex]),
      false,
    );
  });

  it("fails closed on an untrusted or missing sidecar signature", async () => {
    const kp = makePobToolsTestKeypair();
    const other = makePobToolsTestKeypair();
    const body = '{"version":"1.9.0"}';
    const opts = { label: "m.json", publicKeys: [kp.publicKeyHex], requireSignature: true };

    const ok = await verifyPobToolsManifest(
      MANIFEST_URL,
      manifestResponse(body),
      fetcherWith(kp.sign(body)),
      opts,
    );
    assert.equal(ok.verified, true);

    await assert.rejects(
      () =>
        verifyPobToolsManifest(
          MANIFEST_URL,
          manifestResponse(body),
          fetcherWith(other.sign(body)),
          opts,
        ),
      (err: unknown) =>
        isSignatureVerificationError(err) && err.reason === "invalid_pobtools_signature",
    );
    await assert.rejects(
      () => verifyPobToolsManifest(MANIFEST_URL, manifestResponse(body), fetcherWith(null), opts),
      (err: unknown) =>
        isSignatureVerificationError(err) && err.reason === "missing_pobtools_signature",
    );
  });
});
