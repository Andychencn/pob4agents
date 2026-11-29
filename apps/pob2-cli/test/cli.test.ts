import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CLI_VERSION, runCli } from "@pob4agents/pob2-cli";
import { ErrorEnvelopeSchema } from "@pob4agents/schema";

function captureCli(argv: readonly string[]): {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  let stdout = "";
  let stderr = "";
  const code = runCli(argv, {
    stdout: (chunk) => {
      stdout += chunk;
    },
    stderr: (chunk) => {
      stderr += chunk;
    },
  });
  return { code, stdout, stderr };
}

describe("@pob4agents/pob2-cli CLI", () => {
  it("prints help text and structured JSON version", () => {
    const help = captureCli(["--help"]);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /Usage:/);

    const verText = captureCli(["--version"]);
    assert.equal(verText.code, 0);
    assert.equal(verText.stdout.trim(), `pob2 ${CLI_VERSION}`);

    const verJson = captureCli(["--version", "--json"]);
    assert.equal(verJson.code, 0);
    const parsed: unknown = JSON.parse(verJson.stdout);
    assert.ok(
      typeof parsed === "object" && parsed !== null && "ok" in parsed && parsed.ok === true,
    );
  });

  it("locates PoE2 SSOT assets via CLI assets command", () => {
    const res = captureCli(["assets", "--json"]);
    assert.equal(res.code, 0);
    assert.match(res.stdout, /headless_runner\.lua/);
  });

  it("emits schema-valid JSON error envelope on unknown commands", () => {
    const res = captureCli(["nonexistent-cmd", "--json"]);
    assert.equal(res.code, 1);
    const parsed = ErrorEnvelopeSchema.parse(JSON.parse(res.stdout));
    assert.equal(parsed.error.code, "POE2-INVALID-ARGS");
    assert.equal(parsed.meta.command, "nonexistent-cmd");
  });
});
