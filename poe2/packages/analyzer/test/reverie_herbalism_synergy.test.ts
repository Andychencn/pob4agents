// SPDX-License-Identifier: GPL-3.0-only
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type BridgeTransport, ok } from "@pob4agents/core";
import { diagnoseBuild, triageRedTextProbe } from "../src/index.js";
import { createStatefulMockBridge } from "./mock_bridge.js";

const REVERIE_RAW = [
  "Rarity: UNIQUE",
  "Reverie",
  "Shaman Mantle",
  "Grants Skill: Level 18 Rite of Restoration",
  "132% increased Armour and Energy Shield",
  "-10% to Fire Resistance",
  "+21% to Chaos Resistance",
  "Cannot use Life Flasks",
  "Non-Unique Life Flasks apply their Effects constantly",
  "Recovery from Life Flasks cannot be Instant",
  "Recovery from your Life Flasks cannot be applied to anything other than you",
  "42% less Life Flask Recovery",
].join("\n");

const MAGIC_LIFE_FLASK_RAW = [
  "Rarity: MAGIC",
  "Colossal Ultimate Life Flask of the Brewer",
  "Ultimate Life Flask",
  "Recovers 1380 Life over 3 Seconds",
].join("\n");

const UNIQUE_LIFE_FLASK_RAW = [
  "Rarity: UNIQUE",
  "Olroth's Resolve",
  "Ultimate Life Flask",
  "Excess Life Recovery from this Flask is applied as Guard",
].join("\n");

const NORMAL_BODY_RAW = [
  "Rarity: RARE",
  "Viper Shell",
  "Expert Waxed Jacket",
  "+120 to maximum Life",
].join("\n");

function makeFlaskSynergyTransport(opts: {
  readonly bodyRaw: string;
  readonly bodyName: string;
  readonly bodyRarity: string;
  readonly flask?: {
    readonly name: string;
    readonly baseName: string;
    readonly rarity: string;
    readonly raw: string;
  };
}): BridgeTransport {
  const base = createStatefulMockBridge();
  const items: Record<string, unknown>[] = [
    {
      id: 1,
      name: opts.bodyName,
      baseName: "Shaman Mantle",
      rarity: opts.bodyRarity,
      type: "Body Armour",
      raw: opts.bodyRaw,
    },
  ];
  const slots: Record<string, unknown>[] = [{ name: "Body Armour", selItemId: 1 }];
  if (opts.flask !== undefined) {
    items.push({
      id: 2,
      name: opts.flask.name,
      baseName: opts.flask.baseName,
      rarity: opts.flask.rarity,
      type: "Flask",
      raw: opts.flask.raw,
    });
    slots.push({ name: "Flask 1", selItemId: 2 });
  }
  return {
    start: base.transport.start,
    health: base.transport.health,
    close: base.transport.close,
    async request(req) {
      if (req.method === "list_items") {
        return ok({ id: req.id, ok: true, durationMs: 0, result: { slots, items } });
      }
      if (req.method === "list_skills") {
        return ok({
          id: req.id,
          ok: true,
          durationMs: 0,
          result: {
            mainSocketGroup: 1,
            groups: [
              {
                index: 1,
                label: "Berserk",
                enabled: true,
                gems: [
                  { name: "Berserk", isSupport: false, enabled: true },
                  { name: "Herbalism I", isSupport: true, enabled: true },
                  { name: "Cannibalism", isSupport: true, enabled: true },
                ],
              },
            ],
          },
        });
      }
      return base.transport.request(req);
    },
  };
}

describe("Reverie constant non-unique Life Flask synergy with Herbalism and red-text grouping", () => {
  it("exempts Herbalism I from padding_ehp_support and emits a synergy info finding when Reverie and a non-unique Life Flask are equipped", async () => {
    const diag = await diagnoseBuild(
      makeFlaskSynergyTransport({
        bodyName: "Reverie",
        bodyRarity: "UNIQUE",
        bodyRaw: REVERIE_RAW,
        flask: {
          name: "Colossal Ultimate Life Flask of the Brewer",
          baseName: "Ultimate Life Flask",
          rarity: "MAGIC",
          raw: MAGIC_LIFE_FLASK_RAW,
        },
      }),
    );

    const padding = diag.findings.filter((f) => f.category === "padding_ehp_support");
    assert.equal(
      padding.some((f) => f.code === "herbalism"),
      false,
    );
    assert.equal(
      padding.some((f) => f.code === "cannibalism"),
      true,
    );

    const synergy = diag.findings.find((f) => f.category === "constant_life_flask_synergy");
    assert.ok(synergy !== undefined);
    assert.equal(synergy.severity, "info");
    assert.equal(synergy.code, "herbalism_constant_life_flask");
    assert.match(synergy.message, /Herbalism I/);
    assert.match(synergy.message, /Reverie/);
    assert.match(synergy.message, /42% less Life Flask Recovery/);
    assert.match(synergy.message, /not modeled by PoB2/i);
  });

  it("keeps Herbalism padding_ehp_support warning when Reverie is paired only with a Unique Life Flask or no Life Flask", async () => {
    const withUniqueFlask = await diagnoseBuild(
      makeFlaskSynergyTransport({
        bodyName: "Reverie",
        bodyRarity: "UNIQUE",
        bodyRaw: REVERIE_RAW,
        flask: {
          name: "Olroth's Resolve",
          baseName: "Ultimate Life Flask",
          rarity: "UNIQUE",
          raw: UNIQUE_LIFE_FLASK_RAW,
        },
      }),
    );
    assert.equal(
      withUniqueFlask.findings.some(
        (f) => f.category === "padding_ehp_support" && f.code === "herbalism",
      ),
      true,
    );
    assert.equal(
      withUniqueFlask.findings.some((f) => f.category === "constant_life_flask_synergy"),
      false,
    );

    const withNoFlask = await diagnoseBuild(
      makeFlaskSynergyTransport({
        bodyName: "Reverie",
        bodyRarity: "UNIQUE",
        bodyRaw: REVERIE_RAW,
      }),
    );
    assert.equal(
      withNoFlask.findings.some(
        (f) => f.category === "padding_ehp_support" && f.code === "herbalism",
      ),
      true,
    );
  });

  it("keeps Herbalism padding_ehp_support warning when a normal body armour and non-unique Life Flask are equipped", async () => {
    const diag = await diagnoseBuild(
      makeFlaskSynergyTransport({
        bodyName: "Viper Shell",
        bodyRarity: "RARE",
        bodyRaw: NORMAL_BODY_RAW,
        flask: {
          name: "Colossal Ultimate Life Flask of the Brewer",
          baseName: "Ultimate Life Flask",
          rarity: "MAGIC",
          raw: MAGIC_LIFE_FLASK_RAW,
        },
      }),
    );
    const herb = diag.findings.find(
      (f) => f.category === "padding_ehp_support" && f.code === "herbalism",
    );
    assert.ok(herb !== undefined);
    assert.match(herb.message, /Cannot sustain infinite flask charges/);
  });

  it("groups Reverie multi-line Life Flask red-text lines into one balanced combo semantic entry", () => {
    const audit = triageRedTextProbe({
      items: [
        {
          slot: "Body Armour",
          itemId: 10,
          itemName: "Reverie, Shaman Mantle",
          rarity: "UNIQUE",
          line: "Cannot use Life Flasks",
          extraFragment: "Cannot use Life Flasks",
          parseFailure: "extra",
        },
        {
          slot: "Body Armour",
          itemId: 10,
          itemName: "Reverie, Shaman Mantle",
          rarity: "UNIQUE",
          line: "42% less Life Flask Recovery",
          extraFragment: "42% less Life Flask Recovery",
          parseFailure: "extra",
        },
        {
          slot: "Body Armour",
          itemId: 10,
          itemName: "Reverie, Shaman Mantle",
          rarity: "UNIQUE",
          line: "Non-Unique Life Flasks apply their Effects constantly",
          extraFragment: "Non-Unique Life Flasks apply their Effects constantly",
          parseFailure: "extra",
        },
      ],
    });

    assert.equal(audit.coreSuspects.length, 0);
    assert.equal(audit.impactful.length, 1);
    const combo = audit.impactful[0];
    assert.ok(combo !== undefined);
    assert.equal(combo.directionHint, "uncertain");
    assert.match(combo.line, /Cannot use Life Flasks/);
    assert.match(combo.line, /42% less Life Flask Recovery/);
    assert.match(combo.line, /Non-Unique Life Flasks apply their Effects constantly/);
    assert.match(combo.impactSummary, /组合联动机制/);
    assert.match(combo.impactSummary, /常驻生效/);
    assert.equal(audit.filteredByRule.comboConsumed, 2);
    assert.equal(audit.filteredByRule.duplicate, 0);

    const standaloneDownside = triageRedTextProbe({
      items: [
        {
          slot: "Body Armour",
          itemId: 11,
          itemName: "Plain Curse Armour",
          rarity: "UNIQUE",
          line: "42% less Life Flask Recovery",
          extraFragment: "42% less Life Flask Recovery",
          parseFailure: "extra",
        },
      ],
    });
    assert.equal(standaloneDownside.impactful[0]?.directionHint, "likely_overstated");
  });
});
