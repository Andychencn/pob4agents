// SPDX-License-Identifier: GPL-3.0-only
import { AppError, EXIT_CODES, validateUrl } from "@pob4agents/core";
import {
  discoverLatestTreeVersion,
  loadClassSpecsFromTree,
  loadJewelSlotsFromTree,
  loadQuestKeysFromLua,
} from "@pob4agents/lua-bridge";
import { type GameDataStore, getGameDataStore } from "../game_data/store.js";
import { createNetHttpClient, type NetHttpClient } from "../http/net_http.js";
import { isRecord } from "../shared/guards.js";
import { checkPublicHttpsUrl } from "./url_guard.js";
import type { WeGameConvertOptions } from "./wegame_convert.js";
import {
  type SanitizedWeGameBundle,
  sanitizeWeGameResponses,
  WEGAME_METHODS,
  type WeGameMethod,
} from "./wegame_sanitize.js";
import type { ClassSpec } from "./wegame_tables.js";
import { WeGameTranslator } from "./wegame_translate.js";

export const WEGAME_API_BASE =
  "https://www.wegame.com.cn/api/v1/wegame.pallas.poe2.Profile/" as const;
export const WEGAME_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

const SHARE_FRAGMENT_RE = /^#?\/share\/([A-Za-z0-9_-]{16,256})\/?$/;

export type WeGameEndpointPoster = (
  method: WeGameMethod,
  payload: Readonly<Record<string, unknown>>,
) => Promise<unknown>;

export interface FetchWeGameShareOptions {
  readonly timeoutMs?: number | undefined;
  readonly client?: NetHttpClient | undefined;
  readonly poster?: WeGameEndpointPoster | undefined;
  readonly apiBaseUrl?: string | undefined;
  readonly allowLoopbackForTest?: boolean | undefined;
}

/**
 * Validate CN WeGame PoE2 share URL (`https://www.wegame.com.cn/helper/poe2/#/share/<16..256>`).
 * Runs PoE1/PoE2 URL gate first so PoE1 URLs throw `POE2-CROSS-GAME-BLOCK`.
 */
export function parseWeGameShareUrl(rawUrl: string): string {
  const raw = rawUrl.trim();
  validateUrl(raw, { expectedGame: "poe2", cliSubcommand: "import" });

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError(
      "POE2-IMPORT-ERROR",
      "ImportError",
      "Invalid WeGame PoE2 share URL: expected `https://www.wegame.com.cn/helper/poe2/#/share/<share_code>`.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  if (
    parsed.hostname.toLowerCase() === "www.wegame.com.cn" &&
    parsed.pathname.toLowerCase().startsWith("/helper/poe/")
  ) {
    throw new AppError(
      "POE2-CROSS-GAME-BLOCK",
      "CrossGameBlock",
      "WeGame PoE1 share URL (`/helper/poe/`) is blocked in PoE2 CLI; expected PoE2 URL (`/helper/poe2/#/share/<share_code>`).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  if (
    parsed.protocol.toLowerCase() !== "https:" ||
    parsed.hostname.toLowerCase() !== "www.wegame.com.cn" ||
    parsed.port !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/helper/poe2/"
  ) {
    throw new AppError(
      "POE2-IMPORT-ERROR",
      "ImportError",
      "Invalid WeGame PoE2 share URL: expected `https://www.wegame.com.cn/helper/poe2/#/share/<share_code>` (no custom port or credentials).",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const m = SHARE_FRAGMENT_RE.exec(parsed.hash);
  if (m?.[1] === undefined) {
    throw new AppError(
      "POE2-IMPORT-ERROR",
      "ImportError",
      "Invalid WeGame PoE2 share code: fragment must match `#/share/<16..256 chars [A-Za-z0-9_-]>`.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }
  return m[1];
}

/**
 * Concurrently fetch all 5 WeGame endpoints (zero cookies, zero redirects, 4 MiB cap)
 * and return a PII-free sanitized v1 bundle (all-or-nothing).
 */
export async function fetchWeGameShare(
  url: string,
  options: FetchWeGameShareOptions = {},
): Promise<SanitizedWeGameBundle> {
  const shareCode = parseWeGameShareUrl(url);
  const body = { share_code: shareCode, area: 0, from_src: "poe2_helper" };
  const client = options.client ?? createNetHttpClient();
  const base = (options.apiBaseUrl ?? WEGAME_API_BASE).replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 15_000;

  const callEndpoint = async (method: WeGameMethod): Promise<readonly [WeGameMethod, unknown]> => {
    if (options.poster !== undefined) {
      return [method, await options.poster(method, { ...body })];
    }
    const endpointUrl = `${base}/${method}`;
    await checkPublicHttpsUrl(endpointUrl, { allowLoopbackForTest: options.allowLoopbackForTest });
    const resp = await client.request({
      method: "POST",
      url: endpointUrl,
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      timeoutMs,
      maxBytes: WEGAME_MAX_RESPONSE_BYTES,
    });
    if (resp.status !== 200) {
      throw new AppError(
        "POE2-IMPORT-ERROR",
        "ImportError",
        `WeGame ${method} returned HTTP ${resp.status} (redirects and non-200 responses are rejected).`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(resp.body.toString("utf8"));
    } catch (err) {
      throw new AppError(
        "POE2-IMPORT-ERROR",
        "ImportError",
        `WeGame ${method} returned invalid JSON.`,
        { exitCode: EXIT_CODES.INVALID_ARGS, cause: err },
      );
    }
    if (!isRecord(parsed)) {
      throw new AppError(
        "POE2-IMPORT-ERROR",
        "ImportError",
        `WeGame ${method} returned non-object JSON.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    return [method, parsed];
  };

  const pairs = await Promise.all(WEGAME_METHODS.map((m) => callEndpoint(m)));
  const responses: Record<string, unknown> = {};
  for (const [m, data] of pairs) {
    responses[m] = data;
  }
  return sanitizeWeGameResponses(responses);
}

/**
 * Construct a `WeGameTranslator` enriched from the unified SSOT `GameDataStore`.
 */
export function createWeGameTranslatorFromStore(
  store?: GameDataStore | undefined,
): WeGameTranslator {
  const s = store ?? getGameDataStore();
  const l10n = s.getCraftL10n();
  const runes = s.getRuneInstillData().runes;
  const gems = s.getGems();
  return new WeGameTranslator({
    validBases: Object.keys(l10n.baseToSlug),
    zhToBase: l10n.zhToBase,
    runes,
    gems,
  });
}

/**
 * Dynamically load TreeData class specs, jewelSlots, and QuestRewards keys from `engineDir`
 * so `1.0` changes automatically flow into WeGame conversion without hardcoded IDs.
 */
export function buildWeGameConvertOptionsFromEngine(
  options: {
    readonly engineDir?: string | undefined;
    readonly store?: GameDataStore | undefined;
    readonly treeVersion?: string | undefined;
  } = {},
): WeGameConvertOptions {
  const translator = createWeGameTranslatorFromStore(options.store);
  if (options.engineDir === undefined || options.engineDir.trim().length === 0) {
    return {
      translator,
      ...(options.treeVersion !== undefined ? { treeVersion: options.treeVersion } : {}),
    };
  }
  const treeVersion = options.treeVersion ?? discoverLatestTreeVersion(options.engineDir);
  const dynClasses = loadClassSpecsFromTree(options.engineDir, treeVersion);
  const extraClassSpecs: ClassSpec[] | undefined = dynClasses
    ? dynClasses.map((c) => ({
        className: c.className,
        ascendancyName: c.ascendancyName,
        classId: c.classId,
        ascendId: c.ascendId,
        ascendancyInternalId: c.ascendancyInternalId,
      }))
    : undefined;

  const dynSlots = loadJewelSlotsFromTree(options.engineDir, treeVersion);
  let jewelSlots: Record<number, number> | undefined;
  if (dynSlots !== null) {
    jewelSlots = {};
    for (const [k, v] of dynSlots.entries()) {
      jewelSlots[k] = v;
    }
  }

  const dynQuests = loadQuestKeysFromLua(options.engineDir);
  return {
    translator,
    treeVersion,
    ...(extraClassSpecs !== undefined ? { extraClassSpecs } : {}),
    ...(jewelSlots !== undefined ? { jewelSlots } : {}),
    ...(dynQuests !== null
      ? { questBooleanKeys: dynQuests.booleanKeys, questOptionKeys: dynQuests.optionKeys }
      : {}),
  };
}
