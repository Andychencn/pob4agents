// SPDX-License-Identifier: GPL-3.0-only
import type {
  GradDimEntry,
  LoadBearingResistDeficit,
  LoadBearingSlotReport,
  ShoppingItemInput,
  ShoppingListInput,
  SlotBuildContext,
} from "@pob4agents/importers";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function readStr(obj: Readonly<Record<string, unknown>>, key: string, fallback = ""): string {
  const val = obj[key];
  return typeof val === "string" ? val : fallback;
}

function readNum(obj: Readonly<Record<string, unknown>>, key: string): number | undefined {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function parseDamagePairsAvg(raw: string): number {
  let total = 0;
  const re = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/g;
  let m = re.exec(raw);
  while (m !== null) {
    const lo = Number(m[1]);
    const hi = Number(m[2]);
    if (Number.isFinite(lo) && Number.isFinite(hi)) {
      total += (lo + hi) / 2;
    }
    m = re.exec(raw);
  }
  return total;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function parseItemDefencesFromMetaAndRaw(
  meta: Readonly<Record<string, unknown>>,
  rawText: string,
): ShoppingItemInput["currentEquipmentDefences"] {
  let ar = readNum(meta, "ar") ?? readNum(meta, "armour") ?? readNum(meta, "Armour");
  let ev = readNum(meta, "ev") ?? readNum(meta, "evasion") ?? readNum(meta, "Evasion");
  let es = readNum(meta, "es") ?? readNum(meta, "energyShield") ?? readNum(meta, "EnergyShield");
  let pdps = readNum(meta, "pdps") ?? readNum(meta, "physicalDps");
  let edps = readNum(meta, "edps") ?? readNum(meta, "elementalDps");
  let dps = readNum(meta, "dps") ?? readNum(meta, "totalDps");

  let physAvg = 0;
  let eleAvg = 0;
  let chaosAvg = 0;
  let aps = 0;

  if (rawText.trim().length > 0) {
    for (const rawLine of rawText.replace(/\r\n/g, "\n").split("\n")) {
      const ln = rawLine.trim();
      if (ln.length === 0) continue;
      if (ar === undefined) {
        const m = /^Armour\s*:\s*(\d+)/i.exec(ln);
        if (m?.[1] !== undefined) ar = Number.parseInt(m[1], 10);
      }
      if (ev === undefined) {
        const m = /^Evasion(?:\s+Rating)?\s*:\s*(\d+)/i.exec(ln);
        if (m?.[1] !== undefined) ev = Number.parseInt(m[1], 10);
      }
      if (es === undefined) {
        const m = /^Energy\s+Shield\s*:\s*(\d+)/i.exec(ln);
        if (m?.[1] !== undefined) es = Number.parseInt(m[1], 10);
      }
      const physM = /^Physical\s+Damage\s*:\s*(.+)$/i.exec(ln);
      if (physM?.[1] !== undefined) physAvg += parseDamagePairsAvg(physM[1]);
      const eleM = /^(?:Elemental|Fire|Cold|Lightning)\s+Damage\s*:\s*(.+)$/i.exec(ln);
      if (eleM?.[1] !== undefined) eleAvg += parseDamagePairsAvg(eleM[1]);
      const chaosM = /^Chaos\s+Damage\s*:\s*(.+)$/i.exec(ln);
      if (chaosM?.[1] !== undefined) chaosAvg += parseDamagePairsAvg(chaosM[1]);
      const apsM = /^Attacks\s+per\s+Second\s*:\s*(\d+(?:\.\d+)?)/i.exec(ln);
      if (apsM?.[1] !== undefined) {
        const parsedAps = Number(apsM[1]);
        if (Number.isFinite(parsedAps) && parsedAps > 0) aps = parsedAps;
      }
    }
  }

  if (aps > 0) {
    if (pdps === undefined && physAvg > 0) pdps = round2(physAvg * aps);
    if (edps === undefined && eleAvg > 0) edps = round2(eleAvg * aps);
    const totalAvg = physAvg + eleAvg + chaosAvg;
    if (dps === undefined && totalAvg > 0) dps = round2(totalAvg * aps);
  }

  if (
    ar === undefined &&
    ev === undefined &&
    es === undefined &&
    pdps === undefined &&
    edps === undefined &&
    dps === undefined
  ) {
    return undefined;
  }
  return {
    ...(ar !== undefined ? { ar } : {}),
    ...(ev !== undefined ? { ev } : {}),
    ...(es !== undefined ? { es } : {}),
    ...(pdps !== undefined ? { pdps } : {}),
    ...(edps !== undefined ? { edps } : {}),
    ...(dps !== undefined ? { dps } : {}),
  };
}

function parseResistDeficitsRecord(
  raw: unknown,
): Partial<Record<"Fire" | "Cold" | "Lightning" | "Chaos", LoadBearingResistDeficit>> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Partial<Record<"Fire" | "Cold" | "Lightning" | "Chaos", LoadBearingResistDeficit>> =
    {};
  for (const elem of ["Fire", "Cold", "Lightning", "Chaos"] as const) {
    const entry = raw[elem] ?? raw[elem.toLowerCase()];
    if (!isRecord(entry)) continue;
    const beforeSlack = readNum(entry, "beforeSlack");
    const afterSlack = readNum(entry, "afterSlack");
    const lost = readNum(entry, "lost");
    if (beforeSlack !== undefined && afterSlack !== undefined && lost !== undefined) {
      out[elem] = { beforeSlack, afterSlack, lost };
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseAttributeDeficits(
  rawAttrDeficits: unknown,
  rawBricked: unknown,
): Partial<Record<"Str" | "Dex" | "Int", number>> | undefined {
  const out: Partial<Record<"Str" | "Dex" | "Int", number>> = {};
  if (isRecord(rawAttrDeficits)) {
    for (const attr of ["Str", "Dex", "Int"] as const) {
      const v = readNum(rawAttrDeficits, attr) ?? readNum(rawAttrDeficits, attr.toLowerCase());
      if (v !== undefined && v > 0) {
        out[attr] = Math.max(out[attr] ?? 0, v);
      }
    }
  }
  if (isUnknownArray(rawBricked)) {
    for (const item of rawBricked) {
      if (!isRecord(item) || !isRecord(item.missing)) continue;
      for (const attr of ["Str", "Dex", "Int"] as const) {
        const miss = item.missing[attr];
        if (!isRecord(miss)) continue;
        const rawDeficit = readNum(miss, "deficit");
        const needed =
          rawDeficit !== undefined
            ? Math.abs(rawDeficit)
            : Math.max(0, (readNum(miss, "required") ?? 0) - (readNum(miss, "afterRemoval") ?? 0));
        if (needed > 0) {
          out[attr] = Math.max(out[attr] ?? 0, needed);
        }
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function parseLoadBearingEntry(raw: unknown): LoadBearingSlotReport | undefined {
  if (!isRecord(raw)) return undefined;
  const slot = readStr(raw, "slot").trim();
  if (slot.length === 0) return undefined;
  const resistDeficits = parseResistDeficitsRecord(raw.resistDeficits);
  const attributeDeficits = parseAttributeDeficits(raw.attributeDeficits, raw.bricked);
  if (resistDeficits === undefined && attributeDeficits === undefined) {
    return undefined;
  }
  return {
    slot,
    ...(resistDeficits !== undefined ? { resistDeficits } : {}),
    ...(attributeDeficits !== undefined ? { attributeDeficits } : {}),
  };
}

export function extractLoadBearingBySlot(
  probeRes: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, LoadBearingSlotReport> {
  const map = new Map<string, LoadBearingSlotReport>();
  const rawList = probeRes.loadBearingGear;
  if (!isUnknownArray(rawList)) {
    return map;
  }
  for (const entry of rawList) {
    const parsed = parseLoadBearingEntry(entry);
    if (parsed !== undefined) {
      map.set(parsed.slot.toLowerCase(), parsed);
    }
  }
  return map;
}

export function extractOvercapSlack(
  probeRes: Readonly<Record<string, unknown>>,
  summaryRes: Readonly<Record<string, unknown>>,
  auditRes: Readonly<Record<string, unknown>>,
  statsRes: Readonly<Record<string, unknown>>,
): SlotBuildContext["overcapSlack"] {
  const out: Partial<Record<"fire" | "cold" | "lightning" | "chaos", number>> = {};

  if (isRecord(probeRes.resistSlack)) {
    const rs = probeRes.resistSlack;
    for (const [cap, low] of [
      ["Fire", "fire"],
      ["Cold", "cold"],
      ["Lightning", "lightning"],
      ["Chaos", "chaos"],
    ] as const) {
      const entry = rs[cap];
      if (isRecord(entry)) {
        const slack = readNum(entry, "overcapSlack");
        if (slack !== undefined) out[low] = slack;
      }
    }
  }

  if (isRecord(auditRes.resistances)) {
    const resObj = auditRes.resistances;
    for (const [cap, low] of [
      ["fire", "fire"],
      ["cold", "cold"],
      ["lightning", "lightning"],
      ["chaos", "chaos"],
    ] as const) {
      if (out[low] !== undefined) continue;
      const entry = resObj[cap] ?? (isRecord(resObj.elements) ? resObj.elements[cap] : undefined);
      if (isRecord(entry)) {
        const overcap = readNum(entry, "overcap");
        if (overcap !== undefined) {
          out[low] = overcap;
        } else {
          const fin = readNum(entry, "final");
          const capVal = readNum(entry, "cap");
          if (fin !== undefined && capVal !== undefined) out[low] = fin - capVal;
        }
      }
    }
  }

  const stats = isRecord(statsRes.stats) ? statsRes.stats : statsRes;
  const def = isRecord(summaryRes.defence) ? summaryRes.defence : {};
  for (const [prefix, low] of [
    ["Fire", "fire"],
    ["Cold", "cold"],
    ["Lightning", "lightning"],
    ["Chaos", "chaos"],
  ] as const) {
    if (out[low] !== undefined) continue;
    const over = readNum(stats, `${prefix}Overcap`) ?? readNum(def, `${prefix}Overcap`);
    const res = readNum(stats, `${prefix}Resist`) ?? readNum(def, `${prefix}Resist`);
    const max = readNum(stats, `${prefix}ResistMax`) ?? readNum(def, `${prefix}ResistMax`) ?? 75;
    if (over !== undefined && res !== undefined) {
      out[low] = res >= max ? over : res - max;
    } else if (res !== undefined) {
      out[low] = res - max;
    }
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeShares(
  raw: Readonly<
    Partial<Record<"physical" | "fire" | "cold" | "lightning" | "chaos", number | undefined>>
  >,
): SlotBuildContext["damageShares"] {
  let sum = 0;
  for (const k of ["physical", "fire", "cold", "lightning", "chaos"] as const) {
    const v = raw[k];
    if (v !== undefined && Number.isFinite(v) && v > 0) {
      sum += v;
    }
  }
  if (sum <= 0) return undefined;
  const out: Partial<Record<"physical" | "fire" | "cold" | "lightning" | "chaos", number>> = {};
  for (const k of ["physical", "fire", "cold", "lightning", "chaos"] as const) {
    const v = raw[k];
    if (v !== undefined && Number.isFinite(v) && v > 0) {
      out[k] = Math.round((v / sum) * 1000) / 1000;
    }
  }
  return out;
}

export function extractDamageShares(
  auditRes: Readonly<Record<string, unknown>>,
  statsRes: Readonly<Record<string, unknown>>,
  summaryRes: Readonly<Record<string, unknown>>,
  gradients: Readonly<Record<string, GradDimEntry>>,
): SlotBuildContext["damageShares"] {
  if (isRecord(auditRes.conversion)) {
    const conv = auditRes.conversion;
    const candidate =
      (isRecord(conv.finalDamageShares) ? conv.finalDamageShares : undefined) ??
      (isRecord(conv.damageShares) ? conv.damageShares : undefined) ??
      (isRecord(conv.shares) ? conv.shares : undefined);
    if (candidate !== undefined) {
      const shares = normalizeShares({
        physical: readNum(candidate, "physical") ?? readNum(candidate, "Physical"),
        fire: readNum(candidate, "fire") ?? readNum(candidate, "Fire"),
        cold: readNum(candidate, "cold") ?? readNum(candidate, "Cold"),
        lightning: readNum(candidate, "lightning") ?? readNum(candidate, "Lightning"),
        chaos: readNum(candidate, "chaos") ?? readNum(candidate, "Chaos"),
      });
      if (shares !== undefined) return shares;
    }
  }

  const stats = isRecord(statsRes.stats) ? statsRes.stats : statsRes;
  const off = isRecord(summaryRes.offence) ? summaryRes.offence : {};
  for (const suffix of ["DPS", "HitAverage", "Average", "Min"] as const) {
    const shares = normalizeShares({
      physical: readNum(stats, `Physical${suffix}`) ?? readNum(off, `Physical${suffix}`),
      fire: readNum(stats, `Fire${suffix}`) ?? readNum(off, `Fire${suffix}`),
      cold: readNum(stats, `Cold${suffix}`) ?? readNum(off, `Cold${suffix}`),
      lightning: readNum(stats, `Lightning${suffix}`) ?? readNum(off, `Lightning${suffix}`),
      chaos: readNum(stats, `Chaos${suffix}`) ?? readNum(off, `Chaos${suffix}`),
    });
    if (shares !== undefined) return shares;
  }

  return normalizeShares({
    physical: Math.max(0, gradients.flat_phys?.relDpsPerUnit ?? 0),
    fire: Math.max(0, gradients.flat_fire?.relDpsPerUnit ?? 0),
    cold: Math.max(0, gradients.flat_cold?.relDpsPerUnit ?? 0),
    lightning: Math.max(0, gradients.flat_light?.relDpsPerUnit ?? 0),
    chaos: Math.max(0, gradients.flat_chaos?.relDpsPerUnit ?? 0),
  });
}

const SKILL_TAG_PATTERNS: ReadonlyArray<readonly [RegExp, readonly string[]]> = [
  [
    /\b(?:spark|arc|fireball|comet|frostbolt|ice nova|essence drain|contagion|detonate|hexblast|lightning conduit|eye of winter|ball lightning|flame wall|ember|incinerate|cold snap)\b/i,
    ["spell"],
  ],
  [
    /\b(?:lightning arrow|ice shot|gas arrow|explosive shot|galvanic shards|stormburst|tempest flurry|ice strike|boneshatter|sunder|stampede|hammer|rolling slam|earthquake|mace strike|whirling slash|twister)\b/i,
    ["attack"],
  ],
  [
    /\b(?:arrow|shot|shards|bolt|projectile|spark|fireball|frostbolt|ball lightning|eye of winter)\b/i,
    ["projectile"],
  ],
  [
    /\b(?:slam|strike|boneshatter|sunder|stampede|melee|quarterstaff|mace|hammer|cleave|whirling)\b/i,
    ["melee"],
  ],
  [
    /\b(?:skeleton|skeletal|zombie|spectre|raging spirit|minion|golem|unearthed|arsonist|reaver|sniper|cleric)\b/i,
    ["minion"],
  ],
  [/\b(?:fire|flame|ember|infernal|ignite|detonate|arsonist|incinerate)\b/i, ["fire"]],
  [/\b(?:cold|frost|ice|freeze|comet|winter|chill)\b/i, ["cold"]],
  [/\b(?:lightning|spark|arc|shock|storm|tempest|galvanic|voltaic)\b/i, ["lightning"]],
  [/\b(?:chaos|poison|contagion|essence drain|hex|despair|wither)\b/i, ["chaos"]],
  [/\b(?:physical|bleed|impale|boneshatter|sunder|slam|brutal)\b/i, ["physical"]],
];

export function extractDaemonBuildContext(params: {
  readonly skillsRes: Readonly<Record<string, unknown>>;
  readonly summaryRes: Readonly<Record<string, unknown>>;
  readonly auditRes: Readonly<Record<string, unknown>>;
  readonly statsRes: Readonly<Record<string, unknown>>;
  readonly probeRes: Readonly<Record<string, unknown>>;
  readonly gradRes: Readonly<Record<string, unknown>>;
  readonly gradients: Readonly<Record<string, GradDimEntry>>;
}): ShoppingListInput["buildContext"] {
  const overcapSlack = extractOvercapSlack(
    params.probeRes,
    params.summaryRes,
    params.auditRes,
    params.statsRes,
  );
  const damageShares = extractDamageShares(
    params.auditRes,
    params.statsRes,
    params.summaryRes,
    params.gradients,
  );

  const tagSet = new Set<string>();
  const mainIdx = readNum(params.skillsRes, "mainSocketGroup") ?? 1;
  const groups: readonly unknown[] = isUnknownArray(params.skillsRes.groups)
    ? params.skillsRes.groups
    : [];
  const selectedGroup: unknown =
    groups[Math.max(0, Math.trunc(mainIdx) - 1)] ??
    groups.find((g) => isRecord(g) && g.enabled !== false);

  const collectTagsFromText = (text: string): void => {
    for (const [re, tags] of SKILL_TAG_PATTERNS) {
      if (re.test(text)) {
        for (const t of tags) tagSet.add(t);
      }
    }
  };

  if (isRecord(selectedGroup)) {
    collectTagsFromText(readStr(selectedGroup, "label"));
    if (isUnknownArray(selectedGroup.gems)) {
      for (const g of selectedGroup.gems) {
        if (!isRecord(g) || g.enabled === false) continue;
        const isSup = g.isSupport === true;
        if (!isSup) {
          collectTagsFromText(readStr(g, "name", readStr(g, "nameSpec")));
        }
        for (const listKey of ["tags", "skillTags", "flags"] as const) {
          const rawTags = g[listKey];
          if (isUnknownArray(rawTags)) {
            for (const t of rawTags) {
              if (typeof t === "string" && t.trim().length > 0) {
                tagSet.add(t.trim().toLowerCase());
              }
            }
          }
        }
      }
    }
  }

  if (damageShares !== undefined) {
    for (const elem of ["fire", "cold", "lightning", "chaos", "physical"] as const) {
      if ((damageShares[elem] ?? 0) >= 0.15) {
        tagSet.add(elem);
      }
    }
  }

  const isMinion =
    params.gradRes.isMinion === true ||
    readStr(params.summaryRes, "primaryDpsKey") === "MinionCombinedDPS" ||
    tagSet.has("minion");
  if (isMinion) tagSet.add("minion");

  const isSpell =
    tagSet.has("spell") || (params.gradients.inc_spell_dmg?.relDpsPerUnit ?? 0) > 1e-5;
  const isAttack =
    tagSet.has("attack") || (params.gradients.inc_attack_dmg?.relDpsPerUnit ?? 0) > 1e-5;
  if (isSpell) tagSet.add("spell");
  if (isAttack) tagSet.add("attack");

  return {
    isMinion,
    isSpell,
    isAttack,
    ...(tagSet.size > 0 ? { skillTags: [...tagSet].sort() } : {}),
    ...(damageShares !== undefined ? { damageShares } : {}),
    ...(overcapSlack !== undefined ? { overcapSlack } : {}),
  };
}

export function parseOfflineBuildContextDoc(raw: unknown): ShoppingListInput["buildContext"] {
  if (!isRecord(raw)) return {};
  const skillTags = isUnknownArray(raw.skillTags)
    ? raw.skillTags.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
    : undefined;
  const damageShares = isRecord(raw.damageShares)
    ? normalizeShares({
        physical: readNum(raw.damageShares, "physical"),
        fire: readNum(raw.damageShares, "fire"),
        cold: readNum(raw.damageShares, "cold"),
        lightning: readNum(raw.damageShares, "lightning"),
        chaos: readNum(raw.damageShares, "chaos"),
      })
    : undefined;
  let overcapSlack: SlotBuildContext["overcapSlack"];
  if (isRecord(raw.overcapSlack)) {
    const out: Partial<Record<"fire" | "cold" | "lightning" | "chaos", number>> = {};
    for (const k of ["fire", "cold", "lightning", "chaos"] as const) {
      const v = readNum(raw.overcapSlack, k);
      if (v !== undefined) out[k] = v;
    }
    if (Object.keys(out).length > 0) overcapSlack = out;
  }
  return {
    isMinion: raw.isMinion === true,
    isSpell: raw.isSpell === true,
    isAttack: raw.isAttack === true,
    ...(skillTags !== undefined && skillTags.length > 0 ? { skillTags } : {}),
    ...(damageShares !== undefined ? { damageShares } : {}),
    ...(overcapSlack !== undefined ? { overcapSlack } : {}),
  };
}
