// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES } from "@pob4agents/core";
import {
  type AppraiseReportResult,
  buildAppraiseReport,
  buildCxPriceBook,
  buildShoppingList,
  type GradDimEntry,
  type ShoppingGemInput,
  type ShoppingItemInput,
  type ShoppingListInput,
  type ShoppingListResult,
  type TradeFocusMode,
} from "@pob4agents/importers";
import { normalizeSlotName } from "@pob4agents/lua-bridge";
import { callDaemon } from "../../daemon/index.js";
import { parseFloatFlag, parseIntFlag, parseSubFlags } from "../args.js";
import { loadRuneInstillCatalog, parseJsonOrFile } from "../data_loader.js";
import { emitCommandOutput } from "../output.js";
import type { CliCommandContext } from "../types.js";
import {
  parseTrade2CurrencyFlag,
  parseTrade2RealmFlag,
  resolveDefaultLeagueForRealm,
} from "./trade_helpers.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStr(obj: Readonly<Record<string, unknown>>, key: string, fallback = ""): string {
  const val = obj[key];
  return typeof val === "string" ? val : fallback;
}

function readNum(obj: Readonly<Record<string, unknown>>, key: string): number | undefined {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function parseFocusMode(raw: string | undefined): TradeFocusMode {
  const low = (raw ?? "balanced").trim().toLowerCase();
  if (low === "dps" || low === "balanced" || low === "ehp") {
    return low;
  }
  throw new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    `Unsupported --focus '${raw ?? ""}' (expected dps|balanced|ehp).`,
    { exitCode: EXIT_CODES.INVALID_ARGS },
  );
}

function normalizeItemRarity(raw: string): ShoppingItemInput["rarity"] {
  const low = raw.trim().toLowerCase();
  if (low === "unique") return "Unique";
  if (low === "rare") return "Rare";
  if (low === "magic") return "Magic";
  return "Normal";
}

function parseGradientsMap(raw: unknown): Record<string, GradDimEntry> {
  const out: Record<string, GradDimEntry> = {};
  if (!isRecord(raw)) {
    return out;
  }
  for (const [key, val] of Object.entries(raw)) {
    if (!isRecord(val)) continue;
    const relDps = readNum(val, "relDpsPerUnit") ?? 0;
    const relEhp = readNum(val, "relEhpPerUnit") ?? 0;
    out[key] = {
      relDpsPerUnit: relDps,
      relEhpPerUnit: relEhp,
      dStatPerUnit: readNum(val, "dStatPerUnit"),
      dDpsPerUnit: readNum(val, "dDpsPerUnit"),
      dEhpPerUnit: readNum(val, "dEhpPerUnit"),
      scorePerUnit: readNum(val, "scorePerUnit"),
    };
  }
  return out;
}

function parseOfflineItems(rawList: unknown): ShoppingItemInput[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const out: ShoppingItemInput[] = [];
  for (const entry of rawList) {
    if (!isRecord(entry)) continue;
    const slot = readStr(entry, "slot").trim();
    if (slot.length === 0) continue;
    out.push({
      slot,
      name: readStr(entry, "name", slot),
      baseType: readStr(entry, "baseType", readStr(entry, "baseName", "")),
      rarity: normalizeItemRarity(readStr(entry, "rarity", "Rare")),
      rawText: readStr(entry, "rawText", readStr(entry, "raw", "")),
      category: readStr(entry, "category") || undefined,
      levelReq: readNum(entry, "levelReq"),
      cachedPriceEx: readNum(entry, "cachedPriceEx"),
    });
  }
  return out;
}

function parseOfflineGems(rawList: unknown): ShoppingGemInput[] {
  if (!Array.isArray(rawList)) {
    return [];
  }
  const out: ShoppingGemInput[] = [];
  for (const entry of rawList) {
    if (!isRecord(entry)) continue;
    const name = readStr(entry, "name").trim();
    if (name.length === 0) continue;
    out.push({
      name,
      isSupport: entry.isSupport === true,
      level: Math.max(1, Math.trunc(readNum(entry, "level") ?? 1)),
      levelReq: readNum(entry, "levelReq"),
      quality: readNum(entry, "quality"),
      isLineage: entry.isLineage === true,
    });
  }
  return out;
}

async function resolveShoppingListInput(
  ctx: CliCommandContext,
  parsed: ReturnType<typeof parseSubFlags>,
): Promise<ShoppingListInput> {
  const realm = parseTrade2RealmFlag(parsed.strings.get("--realm"));
  const league = resolveDefaultLeagueForRealm(
    ctx,
    realm,
    parsed.strings.get("--league"),
    parsed.strings.get("--meta-dir"),
  );
  const currency = parseTrade2CurrencyFlag(parsed.strings.get("--currency"));
  const budget = parseFloatFlag(parsed.strings.get("--budget"), "--budget", { min: 0.01 });
  const maxLevel = parseIntFlag(parsed.strings.get("--max-level"), "--max-level", {
    min: 1,
    max: 100,
  });
  const focus = parseFocusMode(parsed.strings.get("--focus"));
  const overcapBufferPct = parseIntFlag(parsed.strings.get("--overcap"), "--overcap", {
    min: 0,
    max: 100,
    fallback: 15,
  });

  let socketBoundNames: ReadonlySet<string> | undefined;
  let instillRecipes: ReadonlyMap<string, readonly string[]> | undefined;
  try {
    const cat = loadRuneInstillCatalog({
      assetsDir: ctx.options.assetsDir,
      cwd: ctx.cwd,
      env: ctx.env,
    });
    socketBoundNames = cat.socketBoundNames;
    const map = new Map<string, readonly string[]>();
    for (const inst of cat.instills) {
      map.set(inst.name.toLowerCase(), inst.recipe);
    }
    instillRecipes = map;
  } catch {
    // Optional enrichment.
  }

  const priceBook = buildCxPriceBook([]);
  const buildFileRaw = parsed.strings.get("--build-file");
  if (buildFileRaw !== undefined) {
    const doc = parseJsonOrFile(buildFileRaw, ctx.cwd);
    if (!isRecord(doc)) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        "--build-file must be a JSON object.",
        {
          exitCode: EXIT_CODES.INVALID_ARGS,
        },
      );
    }
    const items = parseOfflineItems(doc.items);
    const gems = parseOfflineGems(doc.gems);
    const gradients = parseGradientsMap(doc.gradients);
    const bctx = isRecord(doc.buildContext) ? doc.buildContext : {};
    return {
      realm,
      league,
      items,
      gems,
      gradients,
      buildContext: {
        isMinion: bctx.isMinion === true,
        isSpell: bctx.isSpell === true,
        isAttack: bctx.isAttack === true,
      },
      priceBook,
      socketBoundNames,
      instillRecipes,
      maxLevel,
      currency,
      budget,
      focus,
      overcapBufferPct,
    };
  }

  const target = normalizeSlotName(parsed.strings.get("--target"));
  const itemsRes = await callDaemon(
    "items",
    { target, include_raw: true },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  );
  const skillsRes = await callDaemon(
    "skills",
    { target },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  ).catch(() => ({ groups: [] }));
  const gradRes = await callDaemon(
    "rpc",
    { target, method: "compute_grad_build", params: { includeResists: true } },
    { runtimeDir: ctx.runtimeDir, env: ctx.env, platform: ctx.options.platform },
  ).catch(() => ({ weights: {} }));

  const byId = new Map<number, Record<string, unknown>>();
  if (Array.isArray(itemsRes.items)) {
    for (const it of itemsRes.items) {
      if (!isRecord(it)) continue;
      const id = readNum(it, "id");
      if (id !== undefined) {
        byId.set(Math.trunc(id), it);
      }
    }
  }
  const items: ShoppingItemInput[] = [];
  if (Array.isArray(itemsRes.slots)) {
    for (const sl of itemsRes.slots) {
      if (!isRecord(sl)) continue;
      const slotName = readStr(sl, "name").trim();
      const selId =
        readNum(sl, "selItemId") ?? readNum(sl, "selectedId") ?? readNum(sl, "itemId") ?? 0;
      const meta = byId.get(Math.trunc(selId));
      if (slotName.length === 0 || meta === undefined) continue;
      items.push({
        slot: slotName,
        name: readStr(meta, "name", readStr(meta, "baseName", slotName)),
        baseType: readStr(meta, "baseName", ""),
        rarity: normalizeItemRarity(readStr(meta, "rarity", "Rare")),
        rawText: readStr(meta, "raw", ""),
        levelReq: readNum(meta, "reqLevel"),
      });
    }
  }

  const gems: ShoppingGemInput[] = [];
  if (Array.isArray(skillsRes.groups)) {
    for (const grp of skillsRes.groups) {
      if (!isRecord(grp) || !Array.isArray(grp.gems)) continue;
      for (const g of grp.gems) {
        if (!isRecord(g)) continue;
        const name = readStr(g, "name", readStr(g, "nameSpec", "")).trim();
        if (name.length === 0) continue;
        gems.push({
          name,
          isSupport: g.isSupport === true,
          level: Math.max(1, Math.trunc(readNum(g, "level") ?? 1)),
          quality: readNum(g, "quality"),
        });
      }
    }
  }

  const gradients = parseGradientsMap(isRecord(gradRes) ? gradRes.weights : {});
  return {
    realm,
    league,
    items,
    gems,
    gradients,
    buildContext: {},
    priceBook,
    socketBoundNames,
    instillRecipes,
    maxLevel,
    currency,
    budget,
    focus,
    overcapBufferPct,
  };
}

function formatShoppingListMarkdown(res: ShoppingListResult): string {
  const lines = [
    `### PoE2 L0 Instant-Buyout Shopping List (${res.realm} | ${res.league} | 0 Search API calls | securable)`,
    `- Items: ${res.items.length} | Consumables: ${res.consumables.length} | Economy: \`${res.economyBasis}\``,
  ];
  for (const item of res.items.slice(0, 20)) {
    lines.push(`- [${item.slot}] ${item.name} (${item.queryKind}) -> ${item.tradeUrl}`);
  }
  for (const c of res.consumables.slice(0, 15)) {
    lines.push(
      `- [Consumable:${c.kind}] ${c.name} x${c.quantity} (~${c.totalPriceEx ?? "?"} Ex) -> ${c.tradeUrl}`,
    );
  }
  for (const w of res.warnings) {
    lines.push(`- [warning] ${w}`);
  }
  return lines.join("\n");
}

function formatAppraiseMarkdown(res: AppraiseReportResult): string {
  const lines = [
    `### PoE2 L0 Build Appraisal (${res.realm} | ${res.league} | 0 Search API calls | ${res.displayCurrency})`,
    `- Consumables total: **${res.consumablesTotalEx} Ex** (${res.consumablesTotalDisplay} ${res.displayCurrency})`,
    `- Known uniques total: **${res.uniquesKnownTotalEx} Ex** (${res.uniquesKnownTotalDisplay} ${res.displayCurrency}) | Unpriced uniques: ${res.unpricedUniqueSlots.length} | Rare slot links: ${res.rareSlotLinks.length}`,
  ];
  for (const w of res.warnings) {
    lines.push(`- [warning] ${w}`);
  }
  return lines.join("\n");
}

export async function handleTradeShoppingList(
  ctx: CliCommandContext,
  args: readonly string[],
): Promise<number> {
  const parsed = parseSubFlags(
    args,
    {
      strings: [
        "--realm",
        "--league",
        "--currency",
        "--budget",
        "--max-level",
        "--focus",
        "--overcap",
        "--build-file",
        "--target",
        "--meta-dir",
      ],
    },
    "trade shopping-list",
  );
  const input = await resolveShoppingListInput(ctx, parsed);
  const report = buildShoppingList(input);
  return emitCommandOutput(ctx, { ...report }, formatShoppingListMarkdown(report));
}

export async function handleTradeAppraise(
  ctx: CliCommandContext,
  args: readonly string[],
): Promise<number> {
  const parsed = parseSubFlags(
    args,
    {
      strings: [
        "--realm",
        "--league",
        "--currency",
        "--budget",
        "--max-level",
        "--focus",
        "--overcap",
        "--build-file",
        "--target",
        "--meta-dir",
      ],
    },
    "trade appraise",
  );
  const input = await resolveShoppingListInput(ctx, parsed);
  const report = buildAppraiseReport(input);
  return emitCommandOutput(ctx, { ...report }, formatAppraiseMarkdown(report));
}
