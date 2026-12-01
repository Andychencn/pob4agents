// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildCnL1DegradedNotice,
  CANONICAL_TABLET_BASES,
  computeReforgeAudit,
  extractBuildStatsSnapshot,
  inspectTablet,
  isRecord,
  ONE_USE_TABLET_UNIQUES,
  PSEUDO_USES_REMAINING_ID,
  planTablet,
  type RawTrade2RealmDocs,
  type Realm,
  resolveRealmMetaBundle,
  resolveSemanticIntent,
  TABLET_SEMANTIC_INTENTS,
  TABLET_STRATEGIES,
  TEN_USE_TABLET_UNIQUES,
  unlockedSlotsForWaystone,
} from "@pob4agents/solvers";

function findRepoRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(dir, "tools", "golden-parity", "fixtures"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  throw new Error("Could not locate repository root from test directory");
}

function readJson(filePath: string): unknown {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function loadMetaDocs(metaDir: string, realm: Realm): RawTrade2RealmDocs {
  return {
    leagues: readJson(path.join(metaDir, `${realm}_leagues.json`)),
    items: readJson(path.join(metaDir, `${realm}_items.json`)),
    stats: readJson(path.join(metaDir, `${realm}_stats.json`)),
  };
}

describe("Gate 2 (#25) Map Device Tablet Pure Kernel", () => {
  const repoRoot = findRepoRoot();
  const metaDir = path.join(repoRoot, "tools", "data-pipeline", "fixtures", "trade2_meta");
  const driftedDir = path.join(metaDir, "drifted_1_0");
  const tabletsDir = path.join(repoRoot, "tools", "golden-parity", "fixtures", "tablets");
  const riskyPath = path.join(
    repoRoot,
    "tools",
    "golden-parity",
    "fixtures",
    "builds",
    "sample_summary_risky.json",
  );

  it("Layer 1 & 2: auto-discovers 8 bases, 10 uniques, and resolves all 34 semantic intents across 3 realms", () => {
    const intlDocs = loadMetaDocs(metaDir, "intl");
    const intlBundle = resolveRealmMetaBundle("intl", intlDocs, intlDocs);
    assert.equal(intlBundle.ok, true);
    if (!intlBundle.ok) {
      return;
    }
    const { intlMeta } = intlBundle.value;
    assert.equal(intlMeta.hasPseudoUses, true);
    for (const base of CANONICAL_TABLET_BASES) {
      assert.equal(intlMeta.canonicalToLocal.get(base), base);
    }

    for (const realm of ["tw", "cn"] as const) {
      const targetDocs = loadMetaDocs(metaDir, realm);
      const bundle = resolveRealmMetaBundle(realm, targetDocs, intlDocs);
      assert.equal(bundle.ok, true);
      if (!bundle.ok) {
        continue;
      }
      assert.equal(bundle.value.targetMeta.normalBases.length, 8);
      assert.equal(bundle.value.targetMeta.uniqueToLocal.size, 10);
      if (realm === "cn") {
        assert.equal(bundle.value.targetMeta.canonicalToLocal.get("Ritual Tablet"), "驱灵仪式石板");
      } else {
        assert.equal(bundle.value.targetMeta.canonicalToLocal.get("Ritual Tablet"), "祭祀碑牌");
      }

      for (const intent of Object.keys(TABLET_SEMANTIC_INTENTS)) {
        const enStat = resolveSemanticIntent(intent, intlMeta, intlMeta);
        const locStat = resolveSemanticIntent(intent, bundle.value.targetMeta, intlMeta);
        assert.notEqual(enStat, null, `intl missed intent '${intent}'`);
        assert.notEqual(locStat, null, `${realm} missed intent '${intent}'`);
        if (enStat !== null && locStat !== null) {
          assert.equal(locStat.id, enStat.id, `stat_id identity mismatch for ${realm}/${intent}`);
        }
      }
    }
  });

  it("tablet plan enforces slot rules, securable hard-lock, 4 1-use uniques vs 6 10-use uniques", () => {
    assert.equal(unlockedSlotsForWaystone(0), 1);
    assert.equal(unlockedSlotsForWaystone(2), 1);
    assert.equal(unlockedSlotsForWaystone(3), 2);
    assert.equal(unlockedSlotsForWaystone(5), 2);
    assert.equal(unlockedSlotsForWaystone(6), 3);
    assert.equal(unlockedSlotsForWaystone(8), 3);

    const intlDocs = loadMetaDocs(metaDir, "intl");
    const cnDocs = loadMetaDocs(metaDir, "cn");
    const cnBundle = resolveRealmMetaBundle("cn", cnDocs, intlDocs);
    assert.equal(cnBundle.ok, true);
    if (!cnBundle.ok) {
      return;
    }

    for (const strategy of TABLET_STRATEGIES) {
      const res = planTablet({
        strategy,
        realm: "cn",
        targetMeta: cnBundle.value.targetMeta,
        intlMeta: cnBundle.value.intlMeta,
        waystoneMods: 6,
        budget: "mid",
      });
      assert.equal(res.queryPayload.query.status.option, "securable");
      assert.equal(res.minUsesApplied, 10);
      assert.equal(res.fallbackApplied, false);
      assert.equal(res.driftWarnings.length, 0);
      assert.ok(res.tradeUrl.startsWith("https://poe.game.qq.com/trade2/search/poe2/"));
      const usesGroup = res.queryPayload.query.stats[0];
      assert.equal(usesGroup?.filters[0]?.id, PSEUDO_USES_REMAINING_ID);
      assert.equal(usesGroup?.filters[0]?.value?.min, 10);
    }

    for (const u of ONE_USE_TABLET_UNIQUES) {
      const res = planTablet({
        strategy: "abyss",
        realm: "cn",
        targetMeta: cnBundle.value.targetMeta,
        intlMeta: cnBundle.value.intlMeta,
        uniqueName: u,
      });
      assert.equal(res.minUsesApplied, 1, `1-use unique '${u}' must default minUsesApplied=1`);
      assert.equal(res.queryPayload.query.status.option, "securable");
    }

    for (const u of TEN_USE_TABLET_UNIQUES) {
      const res = planTablet({
        strategy: "boss",
        realm: "cn",
        targetMeta: cnBundle.value.targetMeta,
        intlMeta: cnBundle.value.intlMeta,
        uniqueName: u,
      });
      assert.equal(res.minUsesApplied, 10, `10-use unique '${u}' must default minUsesApplied=10`);
    }

    const overrideRes = planTablet({
      strategy: "abyss",
      realm: "cn",
      targetMeta: cnBundle.value.targetMeta,
      intlMeta: cnBundle.value.intlMeta,
      uniqueName: "Unforeseen Consequences",
      minUses: 5,
    });
    assert.equal(overrideRes.minUsesApplied, 5);
  });

  it("Layer 3: activates 1.0 drift circuit breaker on drifted_1_0 without emitting broken stat_id", () => {
    const intlDrift = loadMetaDocs(driftedDir, "intl");
    const bundle = resolveRealmMetaBundle("intl", intlDrift, intlDrift);
    assert.equal(bundle.ok, true);
    if (!bundle.ok) {
      return;
    }
    const plan = planTablet({
      strategy: "breach",
      realm: "intl",
      targetMeta: bundle.value.targetMeta,
      intlMeta: bundle.value.intlMeta,
      waystoneMods: 6,
      budget: "mid",
    });
    assert.equal(plan.fallbackApplied, true);
    assert.ok(plan.driftWarnings.length > 0);
    assert.ok(plan.candidateStats.length > 0 && plan.candidateStats.length <= 10);
    assert.equal(plan.queryPayload.query.type, undefined);
    assert.equal(
      plan.queryPayload.query.filters.type_filters.filters.category.option,
      "map.tablet",
    );
    assert.equal(plan.queryPayload.query.status.option, "securable");
  });

  it("Scenario C: fires all 5 build amplifier warnings on sample_summary_risky.json", () => {
    const intlDocs = loadMetaDocs(metaDir, "intl");
    const bundle = resolveRealmMetaBundle("intl", intlDocs, intlDocs);
    const snapRes = extractBuildStatsSnapshot(readJson(riskyPath));
    assert.equal(bundle.ok, true);
    assert.equal(snapRes.ok, true);
    if (!bundle.ok || !snapRes.ok) {
      return;
    }

    const abyssPlan = planTablet({
      strategy: "abyss",
      realm: "intl",
      targetMeta: bundle.value.targetMeta,
      intlMeta: bundle.value.intlMeta,
      buildSummary: snapRes.value,
    });
    const abyssCodes = abyssPlan.buildWarnings.map((w) => w.code);
    assert.ok(abyssCodes.includes("RANDOM_MODS_BRICK_RISK"));
    assert.ok(abyssCodes.includes("ABYSS_LOW_CHAOS_RES"));

    const bossPlan = planTablet({
      strategy: "boss",
      realm: "intl",
      targetMeta: bundle.value.targetMeta,
      intlMeta: bundle.value.intlMeta,
      buildSummary: snapRes.value,
    });
    assert.ok(
      bossPlan.buildWarnings.some(
        (w) => w.code === "BOSS_LOW_MAX_HIT" && w.severity === "critical",
      ),
    );

    const breachPlan = planTablet({
      strategy: "breach",
      realm: "intl",
      targetMeta: bundle.value.targetMeta,
      intlMeta: bundle.value.intlMeta,
      buildSummary: snapRes.value,
    });
    assert.ok(
      breachPlan.buildWarnings.some(
        (w) => w.code === "BREACH_EFFECTIVENESS_SURGE" && w.severity === "warning",
      ),
    );

    const xpPlan = planTablet({
      strategy: "xp",
      realm: "intl",
      targetMeta: bundle.value.targetMeta,
      intlMeta: bundle.value.intlMeta,
      buildSummary: snapRes.value,
    });
    assert.ok(
      xpPlan.buildWarnings.some(
        (w) => w.code === "XP_UNSAFE_AMPLIFIERS" && w.severity === "warning",
      ),
    );
  });

  it("tablet inspect matches 100% of golden manifest.json cases (EN/TW/CN, legacy, reverse-roll, reforge, R-10)", () => {
    const intlDocs = loadMetaDocs(metaDir, "intl");
    const metas = new Map<Realm, ReturnType<typeof resolveRealmMetaBundle>>();
    for (const r of ["intl", "tw", "cn"] as const) {
      const docs = r === "intl" ? intlDocs : loadMetaDocs(metaDir, r);
      metas.set(r, resolveRealmMetaBundle(r, docs, intlDocs));
    }

    const manifestRaw = readJson(path.join(tabletsDir, "manifest.json"));
    assert.equal(isRecord(manifestRaw) && Array.isArray(manifestRaw.cases), true);
    if (!isRecord(manifestRaw) || !Array.isArray(manifestRaw.cases)) {
      return;
    }

    for (const item of manifestRaw.cases) {
      if (!isRecord(item) || !isRecord(item.expected)) {
        continue;
      }
      const id = String(item.id);
      const file = String(item.file);
      const realmRaw = String(item.realm);
      const realm: Realm = realmRaw === "tw" || realmRaw === "cn" ? realmRaw : "intl";
      const metaRes = metas.get(realm);
      assert.equal(metaRes?.ok, true);
      if (metaRes === undefined || !metaRes.ok) {
        continue;
      }
      const text = fs.readFileSync(path.join(tabletsDir, file), "utf8");
      const res = inspectTablet({
        text,
        realm,
        targetMeta: metaRes.value.targetMeta,
      });

      const exp = item.expected;
      assert.equal(res.canonicalBase, exp.canonicalBase, `${id}: canonicalBase`);
      if (typeof exp.baseType === "string") {
        assert.equal(res.baseType, exp.baseType, `${id}: baseType`);
      }
      assert.equal(res.rarity, exp.rarity, `${id}: rarity`);
      assert.equal(res.uniqueName, exp.uniqueName, `${id}: uniqueName`);
      assert.equal(res.usesRemaining, exp.usesRemaining, `${id}: usesRemaining`);
      assert.equal(res.maxUses, exp.maxUses, `${id}: maxUses`);
      assert.equal(res.corrupted, exp.corrupted, `${id}: corrupted`);
      assert.equal(res.verdict, exp.verdict, `${id}: verdict`);
      assert.equal(res.queryPayload.query.status.option, "securable", `${id}: securable lock`);

      if (typeof exp.prefixCount === "number") {
        assert.equal(res.prefixCount, exp.prefixCount, `${id}: prefixCount`);
      }
      if (typeof exp.suffixCount === "number") {
        assert.equal(res.suffixCount, exp.suffixCount, `${id}: suffixCount`);
      }
      if (typeof exp.openPrefix === "number") {
        assert.equal(res.openSlots.openPrefix, exp.openPrefix, `${id}: openPrefix`);
      }
      if (typeof exp.openSuffix === "number") {
        assert.equal(res.openSlots.openSuffix, exp.openSuffix, `${id}: openSuffix`);
      }
      if (exp.requireWeightDisclosure === true) {
        assert.ok(res.weightDisclosure.includes("DropChance=1"), `${id}: R-10 disclosure`);
      }
      if (typeof exp.synergyContains === "string") {
        assert.ok(res.synergyTags.includes(exp.synergyContains), `${id}: synergyContains`);
      }
      if (exp.reverseRollApplies === true) {
        assert.notEqual(res.reverseRollAudit, null, `${id}: reverseRollAudit`);
        assert.equal(res.reverseRollAudit?.value, exp.reverseRollValue, `${id}: reverseRollValue`);
        assert.equal(
          res.reverseRollAudit?.assessment,
          exp.reverseRollAssessment,
          `${id}: reverseRollAssessment`,
        );
      }

      if (Array.isArray(item.reforgeTests)) {
        for (const rt of item.reforgeTests) {
          if (!isRecord(rt)) {
            continue;
          }
          const uses = String(rt.uses)
            .split(",")
            .map((x) => Number.parseInt(x.trim(), 10));
          const rRes = inspectTablet({
            text,
            realm,
            targetMeta: metaRes.value.targetMeta,
            reforgeUses: uses,
          });
          assert.notEqual(rRes.reforgeAudit, null, `${id}: reforgeAudit`);
          assert.equal(rRes.reforgeAudit?.outUses, rt.outUses, `${id}: outUses`);
          assert.equal(rRes.reforgeAudit?.wastedUses, rt.wastedUses, `${id}: wastedUses`);
          assert.equal(
            rRes.reforgeAudit?.classification,
            rt.classification,
            `${id}: classification`,
          );
          assert.equal(rRes.reforgeAudit?.blocked, rt.blocked, `${id}: blocked`);
          if (typeof rt.blockReasonContains === "string") {
            assert.ok(
              rRes.reforgeAudit?.blockReasons.includes(rt.blockReasonContains),
              `${id}: blockReasonContains`,
            );
          }
        }
      }
    }

    const acceptable = computeReforgeAudit([4, 4, 4], "Magic", false, false, false);
    assert.equal(acceptable.classification, "ACCEPTABLE");
    assert.equal(acceptable.outUses, 10);
    assert.equal(acceptable.wastedUses, 2);

    const mixedBlocked = computeReforgeAudit([3, 3, 4], "Magic", false, false, true);
    assert.equal(mixedBlocked.blocked, true);
    assert.ok(mixedBlocked.blockReasons.includes("mixed_base"));

    const degraded = buildCnL1DegradedNotice(
      "https://poe.game.qq.com/trade2/search/poe2/Test",
      401,
    );
    assert.equal(degraded.tier, "L0");
    assert.equal(degraded.authFallback, true);
    assert.equal(degraded.degradedReason, "cn_session_expired");

    const cnMetaRes = metas.get("cn");
    assert.equal(cnMetaRes?.ok, true);
    if (cnMetaRes?.ok) {
      const cnUnique = inspectTablet({
        text: [
          "物品类别: 石板",
          "稀 有 度: 传奇",
          "无常因果",
          "深渊石板",
          "--------",
          "剩余次数：1 (implicit)",
          "--------",
          "区域内额外增加 16 个深渊",
        ].join("\n"),
        targetMeta: cnMetaRes.value.targetMeta,
      });
      assert.equal(cnUnique.realm, "cn");
      assert.equal(cnUnique.uniqueName, "Unforeseen Consequences");
      assert.equal(cnUnique.canonicalBase, "Abyss Tablet");
      assert.equal(cnUnique.maxUses, 1);
      assert.equal(cnUnique.usesRemaining, 1);
      assert.equal(cnUnique.queryPayload.query.status.option, "securable");
    }
  });
});
