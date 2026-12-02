// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import zlib from "node:zlib";
import { computeClosedHourTs } from "@pob4agents/importers";
import { type CliRunOptions, runCli } from "@pob4agents/pob2-cli";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function parseJsonUnknown(raw: string): unknown {
  const parsed: unknown = JSON.parse(raw);
  return parsed;
}

function parseJsonRecord(raw: string): Record<string, unknown> {
  const parsed = parseJsonUnknown(raw);
  assert.ok(isRecord(parsed), `Expected JSON object, got: ${raw.slice(0, 200)}`);
  return parsed;
}

async function captureCli(
  argv: readonly string[],
  options: CliRunOptions = {},
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(
    argv,
    {
      stdout: (chunk) => {
        stdout += chunk;
      },
      stderr: (chunk) => {
        stderr += chunk;
      },
    },
    options,
  );
  return { code, stdout, stderr };
}

const META_DIVINE = "Metadata/Items/Currency/CurrencyModValues";
const META_EXALTED = "Metadata/Items/Currency/CurrencyAddModToRare";
const META_CHAOS = "Metadata/Items/Currency/CurrencyRerollRare";

function seedCachedCx(cacheDir: string, divineExRatio = 255): void {
  const hourTs = computeClosedHourTs();
  const cxDir = path.join(cacheDir, "cx");
  fs.mkdirSync(cxDir, { recursive: true });
  const payload = {
    next_change_id: hourTs + 3600,
    markets: [
      {
        league: "Standard",
        market_id: `${META_DIVINE}|${META_EXALTED}`,
        volume_traded: { [META_DIVINE]: 120, [META_EXALTED]: 120 * divineExRatio },
        lowest_ratio: { [META_DIVINE]: 1, [META_EXALTED]: divineExRatio },
        highest_ratio: { [META_DIVINE]: 1, [META_EXALTED]: divineExRatio },
      },
      {
        league: "Standard",
        market_id: `${META_CHAOS}|${META_EXALTED}`,
        volume_traded: { [META_CHAOS]: 500, [META_EXALTED]: 500 * 11 },
        lowest_ratio: { [META_CHAOS]: 1, [META_EXALTED]: 11 },
        highest_ratio: { [META_CHAOS]: 1, [META_EXALTED]: 11 },
      },
    ],
  };
  fs.writeFileSync(
    path.join(cxDir, `cx_poe2_${hourTs}.json.gz`),
    zlib.gzipSync(Buffer.from(JSON.stringify(payload), "utf8")),
  );
}

const WAND_TEXT = [
  "Item Class: Wands",
  "Rarity: Magic",
  "Attuned Wand",
  "--------",
  "Item Level: 82",
  "--------",
  "78% increased Spell Damage",
].join("\n");

describe("Wave 4 CLI Polish — Live CX in craft odds/plan/next & Cookie Warning Forwarding", () => {
  it("wires resolveCliCxPriceBook into craft odds, craft plan, and craft next (cached CX & offline fallback)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-w4-craft-cx-"));
    try {
      const liveCache = path.join(tmpDir, "cache-live");
      const emptyCache = path.join(tmpDir, "cache-empty");
      fs.mkdirSync(emptyCache, { recursive: true });
      seedCachedCx(liveCache, 255);

      const liveEnv: NodeJS.ProcessEnv = {
        POB2_NO_CHANGELOG_NOTICE: "1",
        POB2_CACHE_DIR: liveCache,
      };
      const emptyEnv: NodeJS.ProcessEnv = {
        POB2_NO_CHANGELOG_NOTICE: "1",
        POB2_CACHE_DIR: emptyCache,
      };

      const oddsLive = await captureCli(
        [
          "craft",
          "odds",
          "--base",
          "Attuned Wand",
          "--ilvl",
          "82",
          "--want",
          "T2 Spell Damage",
          "--league",
          "Standard",
          "--offline",
          "--json",
        ],
        { env: liveEnv },
      );
      assert.equal(oddsLive.code, 0, oddsLive.stdout + oddsLive.stderr);
      assert.match(String(parseJsonRecord(oddsLive.stdout).cxSource ?? ""), /ggg_cx_api/);

      const planLive = await captureCli(
        [
          "craft",
          "plan",
          "--base",
          "Attuned Wand",
          "--ilvl",
          "82",
          "--want",
          "T2 Spell Damage",
          "--league",
          "Standard",
          "--sims",
          "30",
          "--offline",
          "--json",
        ],
        { env: liveEnv },
      );
      assert.equal(planLive.code, 0, planLive.stdout + planLive.stderr);
      assert.match(String(parseJsonRecord(planLive.stdout).cxSource ?? ""), /ggg_cx_api/);

      const nextLive = await captureCli(
        [
          "craft",
          "next",
          "--text",
          WAND_TEXT,
          "--want",
          "T2 Cast Speed",
          "--league",
          "Standard",
          "--sims",
          "30",
          "--offline",
          "--json",
        ],
        { env: liveEnv },
      );
      assert.equal(nextLive.code, 0, nextLive.stdout + nextLive.stderr);
      assert.match(String(parseJsonRecord(nextLive.stdout).cxSource ?? ""), /ggg_cx_api/);

      const planFallback = await captureCli(
        [
          "craft",
          "plan",
          "--base",
          "Attuned Wand",
          "--ilvl",
          "82",
          "--want",
          "T2 Spell Damage",
          "--league",
          "Standard",
          "--sims",
          "20",
          "--offline",
          "--json",
        ],
        { env: emptyEnv },
      );
      assert.equal(planFallback.code, 0, planFallback.stdout + planFallback.stderr);
      assert.equal(parseJsonRecord(planFallback.stdout).cxSource, "offline_baseline");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("forwards explicit expired-cookie warning (0 echo) through craft buy-vs-craft and craft plan|next --compare-market", async () => {
    const secretCookie = "CraftPolishCnSecretToken777";
    const server = http.createServer((req, res) => {
      const echoed = String(req.headers.cookie ?? "");
      res.writeHead(401, { "Content-Type": "application/json", Connection: "close" });
      res.end(
        JSON.stringify({
          error: {
            code: 8,
            message: `Invalid request cookie ${echoed}`,
          },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr !== null && typeof addr === "object");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pob2-w4-craft-401-"));
    const baseEnv: NodeJS.ProcessEnv = {
      POB2_NO_CHANGELOG_NOTICE: "1",
      POB2_CACHE_DIR: path.join(tmpDir, "cache"),
      POB2_CN_TRADE_BASE_URL: `http://127.0.0.1:${addr.port}`,
      POB2_CN_POESESSID: secretCookie,
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "127.0.0.1,localhost",
    };

    try {
      const bvcRes = await captureCli(
        [
          "craft",
          "buy-vs-craft",
          "--base",
          "Attuned Wand",
          "--ilvl",
          "82",
          "--want",
          "T2 Spell Damage",
          "--realm",
          "cn",
          "--league",
          "Standard",
          "--sims",
          "20",
          "--json",
        ],
        { env: baseEnv },
      );
      assert.equal(bvcRes.code, 0, bvcRes.stdout + bvcRes.stderr);
      assert.ok(!bvcRes.stdout.includes(secretCookie));
      assert.ok(!bvcRes.stderr.includes(secretCookie));
      const bvcObj = parseJsonRecord(bvcRes.stdout);
      const bvcWarnings = isUnknownArray(bvcObj.warnings) ? bvcObj.warnings : [];
      assert.ok(
        bvcWarnings.some((w) => typeof w === "string" && /POB2_CN_POESESSID/.test(w)),
        `Expected POB2_CN_POESESSID expiry warning in craft buy-vs-craft, got: ${JSON.stringify(bvcWarnings)}`,
      );

      const planCmpRes = await captureCli(
        [
          "craft",
          "plan",
          "--base",
          "Attuned Wand",
          "--ilvl",
          "82",
          "--want",
          "T2 Spell Damage",
          "--compare-market",
          "--realm",
          "cn",
          "--league",
          "Standard",
          "--sims",
          "20",
          "--json",
        ],
        { env: baseEnv },
      );
      assert.equal(planCmpRes.code, 0, planCmpRes.stdout + planCmpRes.stderr);
      assert.ok(!planCmpRes.stdout.includes(secretCookie));
      const planCmpObj = parseJsonRecord(planCmpRes.stdout);
      const planWarnings = isUnknownArray(planCmpObj.warnings) ? planCmpObj.warnings : [];
      assert.ok(
        planWarnings.some((w) => typeof w === "string" && /POB2_CN_POESESSID/.test(w)),
        `Expected POB2_CN_POESESSID expiry warning in craft plan --compare-market, got: ${JSON.stringify(planWarnings)}`,
      );

      const nextCmpMd = await captureCli(
        [
          "craft",
          "next",
          "--text",
          WAND_TEXT,
          "--want",
          "T2 Cast Speed",
          "--compare-market",
          "--realm",
          "cn",
          "--league",
          "Standard",
          "--sims",
          "20",
        ],
        { env: baseEnv },
      );
      assert.equal(nextCmpMd.code, 0, nextCmpMd.stdout + nextCmpMd.stderr);
      assert.ok(!nextCmpMd.stdout.includes(secretCookie));
      assert.match(nextCmpMd.stdout, /POB2_CN_POESESSID/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
