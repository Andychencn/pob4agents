// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CliErrorEnvelopeSchema,
  CraftInspectOutputSchema,
  CraftPlanOutputSchema,
  createEnvelopeSchema,
  DaemonStatusOutputSchema,
  DataFingerprintSchema,
  DiagnoseOutputSchema,
  ERROR_CATEGORIES,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  exportAllJsonSchemas,
  LoadOutputSchema,
  RESISTANCE_POLICY,
  ResistanceAuditSchema,
  SCHEMA_REGISTRY,
  SCHEMA_VERSION,
  SchemaDriftReportSchema,
  StaleBaseWarningSchema,
  StopOutputSchema,
  SummaryOutputSchema,
  TabletInspectOutputSchema,
  TabletPlanOutputSchema,
  TabletRegexOutputSchema,
  Trade2AuthContextSchema,
  Trade2QueryBodySchema,
  toJsonSchema,
  WaystoneRegexOutputSchema,
  WhatIfOutputSchema,
} from "@pob4agents/schema";
import { z } from "zod";

describe("@pob4agents/schema", () => {
  it("parses success and error envelopes with discriminated union", () => {
    const PingSchema = createEnvelopeSchema(z.object({ pong: z.literal(true) }));

    const okParsed = PingSchema.parse({
      ok: true,
      data: { pong: true },
      meta: {
        schemaVersion: SCHEMA_VERSION,
        tool: "pob2",
        command: "ping",
        durationMs: 1.5,
      },
    });
    assert.equal(okParsed.ok, true);
    assert.equal(okParsed.data.pong, true);

    const errParsed = PingSchema.parse({
      ok: false,
      error: {
        code: "POE2-INVALID-ARGS",
        category: "InvalidArgs",
        message: "Missing required flag",
        exitCode: 1,
        hint: "Run with --help",
      },
      meta: {
        schemaVersion: SCHEMA_VERSION,
        tool: "pob2",
        command: "ping",
      },
    });
    assert.equal(errParsed.ok, false);
    assert.equal(errParsed.error.code, "POE2-INVALID-ARGS");
  });

  it("includes full CLI contract and Token-Guard error codes and categories", () => {
    const requiredCodes = [
      "POE2-CROSS-GAME-BLOCK",
      "POE2-INVALID-FIELD",
      "POE2-UNKNOWN-BASE",
      "POE2-INPUT-TOO-LARGE",
      "POE2-INVALID-CLIPBOARD",
      "POE2-RUNTIME-DIR-PERMISSION",
      "POE2-BOOTSTRAP-PRECHECK-FAILED",
      "POE2-NO-OP",
      "POE2-NO-BUILD",
      "POE2-CLI-MIGRATION",
      "POE2-RATE-LIMITED",
      "POE2-OFFLINE-BLOCKED",
      "POE2-DRIFT-CIRCUIT-BREAKER",
      "POE2-ZIP-BOMB",
      "POE2-CROSS-GAME-HEADER",
      "POE2-COOKIE-LEAK-BLOCK",
    ];
    const codeSet: ReadonlySet<string> = new Set(ERROR_CODES);
    for (const code of requiredCodes) {
      assert.ok(codeSet.has(code), `missing ${code}`);
    }
    assert.ok(ERROR_CATEGORIES.length >= 20);

    const cliErr = CliErrorEnvelopeSchema.parse({
      ok: false,
      game: "poe2",
      errorKind: "InputTooLarge",
      code: "POE2-INPUT-TOO-LARGE",
      error: "Inline input exceeds 4,096 chars.",
      hint: "Pass --clipboard or @file instead.",
    });
    assert.equal(cliErr.code, "POE2-INPUT-TOO-LARGE");
  });

  it("validates core daemon, summary, resistance audit, diagnose, and stop DTOs", () => {
    const status = DaemonStatusOutputSchema.parse({
      ok: true,
      game: "poe2",
      pid: 4242,
      alive: true,
      winLuaHost: true,
      stateFile: "daemon_poe2.json",
      main: { alive: true, hasLoadedBuild: true },
    });
    assert.equal(status.alive, true);

    const load = LoadOutputSchema.parse({
      ok: true,
      game: "poe2",
      loaded: true,
      target: "main",
      sourceLabel: "sample.xml",
      buildInfo: {
        level: 92,
        classId: 9,
        className: "Mercenary",
        ascendClassName: "Gemling Legionnaire",
        treeVersion: "0_5",
      },
    });
    assert.equal(load.buildInfo.level, 92);

    const summary = SummaryOutputSchema.parse({
      ok: true,
      game: "poe2",
      build: load.buildInfo,
      primaryDpsKey: "CombinedDPS",
      primaryDps: 123729.47,
      totalEhp: 10702.3,
      life: 2409,
      spirit: 160,
      offence: { CombinedDPS: 123729.47 },
      defence: { FireResist: 75, ColdResist: 75, LightningResist: 75, ChaosResist: 50 },
      warnings: [],
    });
    assert.equal(summary.life, 2409);

    const resAudit = ResistanceAuditSchema.parse({
      policy: RESISTANCE_POLICY,
      overcapTargetPct: 15,
      elements: {
        Fire: {
          final: 75,
          total: 95,
          cap: 75,
          overcapBuffer: 20,
          capped: true,
          status: "capped_with_buffer",
        },
        Cold: {
          final: 75,
          total: 92,
          cap: 75,
          overcapBuffer: 17,
          capped: true,
          status: "capped_with_buffer",
        },
        Lightning: {
          final: 75,
          total: 80,
          cap: 75,
          overcapBuffer: 5,
          capped: true,
          status: "capped_low_overcap",
        },
        Chaos: {
          final: 50,
          total: 50,
          cap: 75,
          overcapBuffer: -25,
          capped: true,
          status: "healthy",
        },
      },
      allElementalCapped: true,
      issues: [],
    });
    assert.equal(resAudit.policy, "cap_plus_overcap_buffer_no_equalization");

    assert.throws(() =>
      ResistanceAuditSchema.parse({
        ...resAudit,
        policy: "equalize_tri_res",
      }),
    );

    const diagnose = DiagnoseOutputSchema.parse({
      ok: true,
      game: "poe2",
      summary,
      audit: { resistances: resAudit, dehydration: { flagged: false } },
      findings: [],
    });
    assert.equal(diagnose.audit.resistances.allElementalCapped, true);

    const stop = StopOutputSchema.parse({ ok: true, game: "poe2", stopped: true });
    assert.equal(stop.stopped, true);
  });

  it("hard-locks Trade2 status to securable and validates auth tiers", () => {
    const validQuery = Trade2QueryBodySchema.parse({
      query: {
        status: { option: "securable" },
        type: "Breach Tablet",
        stats: [
          {
            type: "and",
            filters: [{ id: "pseudo.pseudo_number_of_uses_remaining", value: { min: 10 } }],
          },
        ],
      },
    });
    assert.equal(validQuery.query.status.option, "securable");

    for (const forbiddenStatus of ["online", "available", "onlineleague", "any"]) {
      assert.throws(() =>
        Trade2QueryBodySchema.parse({
          query: { status: { option: forbiddenStatus } },
        }),
      );
    }

    const authCtx = Trade2AuthContextSchema.parse({
      realm: "intl",
      authTier: "guest",
      complexityBudget: 45,
      host: "www.pathofexile.com",
      degradedReason: "intl_session_expired",
    });
    assert.equal(authCtx.authTier, "guest");
  });

  it("validates tablet plan/inspect/regex, waystone regex, craft, what-if, and stale-base DTOs", () => {
    const plan = TabletPlanOutputSchema.parse({
      ok: true,
      game: "poe2",
      realm: "intl",
      league: "Standard",
      strategy: "breach",
      budget: "mid",
      waystoneMods: 6,
      unlockedSlots: 3,
      canonicalBase: "Breach Tablet",
      minUsesApplied: 10,
      queryPayload: { query: { status: { option: "securable" } } },
      tradeUrl: "https://www.pathofexile.com/trade2/search/poe2/Standard",
      fallbackApplied: false,
      driftWarnings: [],
      candidateStats: [],
    });
    assert.equal(plan.minUsesApplied, 10);

    const inspect = TabletInspectOutputSchema.parse({
      ok: true,
      game: "poe2",
      realm: "intl",
      canonicalBase: "Breach Tablet",
      baseType: "Breach Tablet",
      rarity: "Magic",
      uniqueName: null,
      usesRemaining: 10,
      maxUses: 10,
      corrupted: false,
      prefixCount: 1,
      suffixCount: 0,
      openSlots: { openPrefix: 0, openSuffix: 1 },
      verdict: "UPGRADE_CANDIDATE",
      synergyTags: ["breach"],
      weightDisclosure: "R-10: DropChance=1 weights are undisclosed.",
    });
    assert.equal(inspect.verdict, "UPGRADE_CANDIDATE");

    const tRegex = TabletRegexOutputSchema.parse({
      ok: true,
      game: "poe2",
      realm: "cn",
      strategy: "breach",
      regex: '"裂隙"',
      charCount: 4,
      maxChars: 50,
      coveredTargets: ["breach_density"],
      omittedTargets: [],
      truncated: false,
    });
    assert.equal(tRegex.maxChars, 50);

    assert.throws(() =>
      WaystoneRegexOutputSchema.parse({
        ok: true,
        game: "poe2",
        realm: "intl",
        regex: "x".repeat(51),
        charCount: 51,
        maxChars: 50,
        coveredTargets: [],
        omittedTargets: [],
        truncated: false,
      }),
    );

    const stale = StaleBaseWarningSchema.parse({
      kind: "stale-base",
      code: "POE2-STALE-BASE",
      legacyPrefix: "Expert",
      rawBase: "Expert Hexer's Robe",
      canonicalBase: "Hexer's Robe",
      patchRemoved: "0.2.0",
      message: "Legacy 0.1 'Expert' base prefix was removed.",
      remediation: "Re-copy the item from PoE2 0.5.5+.",
    });
    assert.equal(stale.kind, "stale-base");

    const craftInspect = CraftInspectOutputSchema.parse({
      ok: true,
      game: "poe2",
      baseName: "Expert Hexer's Robe",
      baseSlug: "Body_Armours_int",
      rarity: "rare",
      ilvl: 82,
      corrupted: false,
      prefixCount: 1,
      suffixCount: 0,
      hasCrafted: false,
      hasDesecrated: false,
      hasFractured: false,
      mods: [],
      staleBaseWarning: stale,
    });
    assert.equal(craftInspect.staleBaseWarning?.legacyPrefix, "Expert");

    const craftPlan = CraftPlanOutputSchema.parse({
      ok: true,
      game: "poe2",
      baseName: "Attuned Wand",
      baseSlug: "Wands",
      ilvl: 82,
      targets: ["T1 Spell Damage"],
      stateCount: 684,
      policyIters: 11,
      expectedEx: 626.0281,
      p50Ex: 443.15,
      p80Ex: 960.02,
      p95Ex: 1751.49,
      restartRate: 0.9862,
      steps: [],
    });
    assert.equal(craftPlan.stateCount, 684);

    const whatIf = WhatIfOutputSchema.parse({
      ok: true,
      game: "poe2",
      target: "main",
      applied: false,
      ops: [{ op: "config", applied: true }],
      delta: {
        primaryDps: { before: 100000, after: 105000, delta: 5000, deltaPct: 5 },
      },
      restoreFallback: null,
    });
    assert.equal(whatIf.applied, false);
  });

  it("validates fingerprint and drift schemas", () => {
    const fp = DataFingerprintSchema.parse({
      target: "trade2_meta/intl_stats",
      schemaHash: "a".repeat(64),
      fieldCount: 42,
      generatedAt: "2026-01-01T00:00:00Z",
    });
    assert.equal(fp.fieldCount, 42);

    const report = SchemaDriftReportSchema.parse({
      baselineFingerprint: "a".repeat(64),
      candidateFingerprint: "b".repeat(64),
      drifted: true,
      changes: [
        {
          path: "result[0].entries[0].id",
          kind: "type_changed",
          expected: "string",
          actual: "number",
        },
      ],
    });
    assert.equal(report.drifted, true);
    assert.equal(report.changes.length, 1);
  });

  it("exports draft-2020-12 JSON Schemas for all registered DTOs", () => {
    const jsonSchema = toJsonSchema(ErrorEnvelopeSchema);
    assert.equal(jsonSchema.type, "object");
    assert.equal(typeof jsonSchema.properties, "object");

    const all = exportAllJsonSchemas();
    assert.equal(Object.keys(all).length, Object.keys(SCHEMA_REGISTRY).length);
    for (const [name, exported] of Object.entries(all)) {
      assert.equal(exported.type, "object", `${name} JSON Schema should have type=object`);
    }
  });
});
