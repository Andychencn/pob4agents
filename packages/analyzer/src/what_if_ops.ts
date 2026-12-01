import {
  AppError,
  checkInput,
  checkInputItemRaw,
  EXIT_CODES,
  normalizePoe2EquipmentSlot,
} from "@pob4agents/core";
import type { SnapshotWorker } from "@pob4agents/lua-bridge";
import type { WhatIfOpResult } from "@pob4agents/schema";
import type { WhatIfModEdit, WhatIfMutationSpec } from "./what_if_spec.js";
import {
  makeNoOpError,
  readInteger,
  readNumberArray,
  readRecord,
  readRecordArray,
  readStringOr,
} from "./worker_adapter.js";

export interface InternalOpOutcome {
  readonly op: WhatIfOpResult;
  readonly changed: boolean;
  readonly noOpReason?: string | undefined;
}

const ATTR_MAP: Readonly<Record<string, 1 | 2 | 3>> = {
  str: 1,
  strength: 1,
  "1": 1,
  dex: 2,
  dexterity: 2,
  "2": 2,
  int: 3,
  intelligence: 3,
  "3": 3,
};

function slotEquippedId(
  slots: ReadonlyArray<Readonly<Record<string, unknown>>>,
  slotName: string,
): number {
  for (const s of slots) {
    if (readStringOr(s, "name") === slotName) {
      return (
        readInteger(s, "selItemId", 0) ||
        readInteger(s, "selectedId", 0) ||
        readInteger(s, "itemId", 0)
      );
    }
  }
  return 0;
}

export async function applyTreeNodeOp(
  worker: SnapshotWorker,
  spec: WhatIfMutationSpec,
  applyFlag: boolean,
): Promise<InternalOpOutcome> {
  const nid = spec.treeNode ?? 0;
  const anointPreview = spec.anointPreview === true;
  if (anointPreview && applyFlag) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      "Cannot combine --apply with --anoint-preview/--isolated-node: a disconnected node will be dropped on XML reload.",
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  const tsBefore = await worker.call("get_tree_state", {});
  const beforeAlloc = new Set(
    readNumberArray(tsBefore, "allocatedNodes").map((n) => Math.trunc(n)),
  );

  let isolated: Record<string, unknown> | undefined;
  let degradedWarning: string | undefined;
  try {
    isolated = await worker.call("eval_isolated_node", { id: nid });
  } catch (error) {
    degradedWarning = `[what-if-degraded] eval_isolated_node failed for node ${nid} (${error instanceof Error ? error.message : String(error)}).`;
  }
  const nodeName = (isolated ? readStringOr(isolated, "name") : "") || String(nid);

  if (anointPreview) {
    const tog = await worker.call("toggle_isolated_node", { id: nid });
    const opDir = readStringOr(tog, "op") || (beforeAlloc.has(nid) ? "remove" : "add");
    return {
      changed: true,
      op: {
        op: "tree_click",
        applied: true,
        noOp: false,
        detail: `isolated ${opDir} node ${nid} (${nodeName})`,
        connectivityWarning: `Anoint/isolated preview for node ${nid} (${nodeName}): evaluated without travel path.`,
        ...(degradedWarning !== undefined ? { degradedWarning } : {}),
      },
    };
  }

  const clickRes = await worker.call("tree_click", { id: nid });
  const tsAfter = Array.isArray(clickRes.allocatedNodes)
    ? clickRes
    : await worker.call("get_tree_state", {});
  const afterAlloc = new Set(readNumberArray(tsAfter, "allocatedNodes").map((n) => Math.trunc(n)));
  const nodesDelta = afterAlloc.size - beforeAlloc.size;
  const changed = nodesDelta !== 0 || [...afterAlloc].some((id) => !beforeAlloc.has(id));

  let connWarn: string | undefined;
  if (clickRes.blocked) {
    connWarn = `Node ${nid} (${nodeName}) blocked by engine rule: ${String(clickRes.blocked)}.`;
  } else if (clickRes.needsAttribute) {
    connWarn = `Node ${nid} (${nodeName}) is a +5 Attribute node; specify attributeNode + attribute (str|dex|int).`;
  } else if (!changed) {
    connWarn = `Node ${nid} (${nodeName}) is unreachable/disconnected and was not allocated.`;
  }

  return {
    changed,
    noOpReason: changed ? undefined : (connWarn ?? `tree_click(${nid}) made no allocation changes`),
    op: {
      op: "tree_click",
      applied: changed,
      noOp: !changed,
      detail: `node ${nid} (${nodeName}), delta=${nodesDelta}`,
      ...(connWarn !== undefined ? { connectivityWarning: connWarn } : {}),
      ...(degradedWarning !== undefined ? { degradedWarning } : {}),
    },
  };
}

export async function applySkillWeaponSetOp(
  worker: SnapshotWorker,
  spec: WhatIfMutationSpec,
): Promise<InternalOpOutcome> {
  const grpIdx = spec.gemGroup ?? 1;
  if (grpIdx < 1) {
    throw new AppError(
      "POE2-INVALID-ARGS",
      "InvalidArgs",
      `Invalid gemGroup ${grpIdx}; skill socket group index is 1-based (>= 1).`,
      { exitCode: EXIT_CODES.INVALID_ARGS },
    );
  }

  let preMatchedGroup = true;
  let preNoOp = false;
  try {
    const wsState = await worker.call("get_weapon_set_state", {});
    const bindings = readRecordArray(wsState, "skillWeaponSets");
    if (bindings.length > 0) {
      const existing = bindings[grpIdx - 1];
      if (existing === undefined) {
        preMatchedGroup = false;
      } else {
        const curSet1 = typeof existing.set1 === "boolean" ? existing.set1 : undefined;
        const curSet2 = typeof existing.set2 === "boolean" ? existing.set2 : undefined;
        const set1Same = spec.set1 === undefined || curSet1 === spec.set1;
        const set2Same = spec.set2 === undefined || curSet2 === spec.set2;
        if (curSet1 !== undefined && curSet2 !== undefined && set1Same && set2Same) {
          preNoOp = true;
        }
      }
    }
  } catch {
    // Fallback to bridge RPC result flags.
  }

  if (!preMatchedGroup) {
    return {
      changed: false,
      noOpReason: `set_skill_weapon_set matched 0 skill groups for index ${grpIdx} (POE2-NO-OP).`,
      op: {
        op: "set_skill_weapon_set",
        applied: false,
        noOp: true,
        detail: `group #${grpIdx} not found`,
      },
    };
  }

  const wsp: Record<string, unknown> = { index: grpIdx };
  if (spec.gemIndex !== undefined) {
    if (spec.gemIndex < 1) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Invalid gemIndex ${spec.gemIndex}; must be >= 1.`,
        {
          exitCode: EXIT_CODES.INVALID_ARGS,
        },
      );
    }
    wsp.gemIndex = spec.gemIndex;
  }
  if (spec.set1 !== undefined) wsp.set1 = spec.set1;
  if (spec.set2 !== undefined) wsp.set2 = spec.set2;

  const wsRes = await worker.call("set_skill_weapon_set", wsp);
  const rpcNoOp =
    wsRes.noOp === true ||
    wsRes.changed === false ||
    (wsRes.matchedCount !== undefined && readInteger(wsRes, "matchedCount", 1) === 0);
  const isNoOp = rpcNoOp || (wsRes.changed !== true && preNoOp);

  return {
    changed: !isNoOp,
    noOpReason: isNoOp
      ? `set_skill_weapon_set on group #${grpIdx} produced no binding change (target equals existing binding or 0 matching skills).`
      : undefined,
    op: {
      op: "set_skill_weapon_set",
      applied: !isNoOp,
      noOp: isNoOp,
      detail: `group #${grpIdx} set1=${String(spec.set1 ?? "keep")} set2=${String(spec.set2 ?? "keep")}`,
    },
  };
}

export async function applyModEditOp(
  worker: SnapshotWorker,
  edit: WhatIfModEdit,
): Promise<InternalOpOutcome> {
  const matchLow = edit.match.toLowerCase();
  const isCustom = edit.target === "custom_mods" || edit.slot === undefined;

  if (isCustom) {
    const cfg = await worker.call("list_config", {});
    const existing = readStringOr(cfg, "customMods");
    const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
    let matchCount = 0;
    const updated: string[] = [];
    for (const ln of lines) {
      if (ln.toLowerCase().includes(matchLow)) {
        matchCount += 1;
        if (!edit.remove) updated.push(edit.replace ?? ln);
      } else {
        updated.push(ln);
      }
    }
    const nextText = updated.join("\n");
    if (matchCount === 0 || nextText === existing) {
      return {
        changed: false,
        noOpReason: `modEdit on customMods matched 0 lines for pattern ${JSON.stringify(edit.match)} (POE2-NO-OP).`,
        op: {
          op: "mod_edit",
          applied: false,
          noOp: true,
          detail: `customMods match=${JSON.stringify(edit.match)} (0 matches)`,
        },
      };
    }
    await worker.call("set_custom_mods", { text: nextText });
    return {
      changed: true,
      op: {
        op: "mod_edit",
        applied: true,
        noOp: false,
        detail: `customMods edited ${matchCount} line(s)`,
      },
    };
  }

  const canonSlot = normalizePoe2EquipmentSlot(edit.slot, { command: "what-if" });
  const listing = await worker.call("list_items", {});
  const slots = readRecordArray(listing, "slots");
  const items = readRecordArray(listing, "items");
  const selId = slotEquippedId(slots, canonSlot);
  const itemObj = items.find((it) => readInteger(it, "id", 0) === selId);
  let rawText = itemObj !== undefined ? readStringOr(itemObj, "raw") : "";
  if (rawText.length === 0 && selId > 0) {
    rawText = readStringOr(await worker.call("item_raw", { id: selId }), "raw");
  }
  if (rawText.length === 0) {
    return {
      changed: false,
      noOpReason: `modEdit on slot '${canonSlot}' found no equipped item text (0 matches; POE2-NO-OP).`,
      op: { op: "mod_edit", applied: false, noOp: true, detail: `slot=${canonSlot} empty` },
    };
  }

  const lines = rawText.split(/\r?\n/);
  let matchCount = 0;
  const updated: string[] = [];
  for (const ln of lines) {
    if (ln.toLowerCase().includes(matchLow)) {
      matchCount += 1;
      if (!edit.remove) updated.push(edit.replace ?? ln);
    } else {
      updated.push(ln);
    }
  }
  const nextRaw = updated.join("\n");
  if (matchCount === 0 || nextRaw === rawText) {
    return {
      changed: false,
      noOpReason: `modEdit on slot '${canonSlot}' matched 0 lines for pattern ${JSON.stringify(edit.match)} (POE2-NO-OP).`,
      op: {
        op: "mod_edit",
        applied: false,
        noOp: true,
        detail: `slot=${canonSlot} match=${JSON.stringify(edit.match)} (0 matches)`,
      },
    };
  }
  await worker.call("add_item", { raw: nextRaw, slotName: canonSlot });
  return {
    changed: true,
    op: {
      op: "mod_edit",
      applied: true,
      noOp: false,
      detail: `slot=${canonSlot} edited ${matchCount} line(s)`,
    },
  };
}

async function applyEquipAndTreeOps(
  worker: SnapshotWorker,
  spec: WhatIfMutationSpec,
  applyFlag: boolean,
  outcomes: InternalOpOutcome[],
): Promise<void> {
  if (spec.weaponSwap !== undefined) {
    await worker.call("set_weapon_swap", { on: spec.weaponSwap });
    outcomes.push({
      changed: true,
      op: {
        op: "weapon_swap",
        applied: true,
        noOp: false,
        detail: `on=${String(spec.weaponSwap)}`,
      },
    });
  }
  if (spec.allocMode !== undefined) {
    await worker.call("set_alloc_mode", { mode: spec.allocMode });
    outcomes.push({
      changed: true,
      op: { op: "alloc_mode", applied: true, noOp: false, detail: `mode=${spec.allocMode}` },
    });
  }
  if (spec.treeNode !== undefined) {
    outcomes.push(await applyTreeNodeOp(worker, spec, applyFlag));
  }
  if (spec.attributeNode !== undefined) {
    const attrIdx =
      ATTR_MAP[
        String(spec.attribute ?? "")
          .trim()
          .toLowerCase()
      ];
    if (attrIdx === undefined) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Invalid attribute ${JSON.stringify(spec.attribute)}; expected str/dex/int or 1/2/3.`,
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    await worker.call("tree_attribute", { id: spec.attributeNode, attribute: attrIdx });
    outcomes.push({
      changed: true,
      op: {
        op: "tree_attribute",
        applied: true,
        noOp: false,
        detail: `node=${spec.attributeNode} attribute=${attrIdx}`,
      },
    });
  }
  if (spec.itemText !== undefined && spec.itemText.trim().length > 0) {
    const rawItem = spec.itemText.trim();
    checkInputItemRaw(rawItem);
    const addParams: Record<string, unknown> = { raw: rawItem };
    if (spec.slot !== undefined) addParams.slotName = spec.slot;
    const addRes = await worker.call("add_item", addParams);
    const itemObj = readRecord(addRes, "item");
    const itemId = readInteger(itemObj, "id", 0) || readInteger(addRes, "id", 0);
    if (itemId <= 0) {
      throw new AppError(
        "POE2-BRIDGE-ERROR",
        "BridgeError",
        "Failed to add item for what-if: bridge did not return an item ID.",
        { exitCode: EXIT_CODES.INVALID_ARGS },
      );
    }
    if (spec.slot !== undefined) {
      const slots = readRecordArray(addRes, "slots");
      if (slots.length > 0 && slotEquippedId(slots, spec.slot) !== itemId) {
        await worker.call("equip_item", { id: itemId, slotName: spec.slot });
      }
    }
    outcomes.push({
      changed: true,
      op: {
        op: "equip_item",
        applied: true,
        noOp: false,
        detail: `slot=${spec.slot ?? "auto"} itemId=${itemId}`,
      },
    });
  } else if (spec.unequipSlot !== undefined) {
    let wasEmpty = false;
    try {
      const listing = await worker.call("list_items", {});
      const slots = readRecordArray(listing, "slots");
      if (slots.length > 0 && slotEquippedId(slots, spec.unequipSlot) === 0) {
        wasEmpty = true;
      }
    } catch {
      wasEmpty = false;
    }
    if (wasEmpty) {
      outcomes.push({
        changed: false,
        noOpReason: `Slot '${spec.unequipSlot}' is already empty (POE2-NO-OP).`,
        op: {
          op: "unequip_slot",
          applied: false,
          noOp: true,
          detail: `slot '${spec.unequipSlot}' already empty`,
        },
      });
    } else {
      await worker.call("unequip_slot", { slotName: spec.unequipSlot });
      outcomes.push({
        changed: true,
        op: { op: "unequip_slot", applied: true, noOp: false, detail: `slot=${spec.unequipSlot}` },
      });
    }
  }
}

async function applySkillAndConfigOps(
  worker: SnapshotWorker,
  spec: WhatIfMutationSpec,
  outcomes: InternalOpOutcome[],
): Promise<void> {
  if (spec.level !== undefined) {
    let prevLv: number | undefined;
    try {
      const info = await worker.call("get_build_info", {});
      const parsed = readInteger(info, "level", -1);
      if (parsed > 0) prevLv = parsed;
    } catch {
      prevLv = undefined;
    }
    if (prevLv !== undefined && prevLv === spec.level) {
      outcomes.push({
        changed: false,
        noOpReason: `Character level is already ${spec.level} (POE2-NO-OP).`,
        op: { op: "level", applied: false, noOp: true, detail: `level already ${spec.level}` },
      });
    } else {
      await worker.call("set_build_field", { field: "level", value: spec.level });
      outcomes.push({
        changed: true,
        op: { op: "level", applied: true, noOp: false, detail: `level=${spec.level}` },
      });
    }
  }

  if (
    spec.gemGroup !== undefined &&
    spec.gemIndex !== undefined &&
    (spec.gemLevel !== undefined || spec.gemQuality !== undefined || spec.gemEnabled !== undefined)
  ) {
    const gp: Record<string, unknown> = { group: spec.gemGroup, index: spec.gemIndex };
    if (spec.gemLevel !== undefined) gp.level = spec.gemLevel;
    if (spec.gemQuality !== undefined) gp.quality = spec.gemQuality;
    if (spec.gemEnabled !== undefined) gp.enabled = spec.gemEnabled;
    const gemRes = await worker.call("set_gem", gp);
    const noOp = gemRes.noOp === true || gemRes.changed === false;
    outcomes.push({
      changed: !noOp,
      noOpReason: noOp
        ? `set_gem on group #${spec.gemGroup} gem #${spec.gemIndex} was a no-op.`
        : undefined,
      op: {
        op: "set_gem",
        applied: !noOp,
        noOp,
        detail: `group=${spec.gemGroup} index=${spec.gemIndex}`,
      },
    });
  }

  if (spec.set1 !== undefined || spec.set2 !== undefined) {
    outcomes.push(await applySkillWeaponSetOp(worker, spec));
  }

  if (spec.configKey !== undefined) {
    checkInput(spec.configKey, "config_var");
    const cfgRes = await worker.call("set_config", {
      var: spec.configKey,
      value: spec.configValue,
    });
    const noOp = cfgRes.noOp === true || cfgRes.changed === false;
    outcomes.push({
      changed: !noOp,
      noOpReason: noOp ? `set_config(${spec.configKey}) produced no change.` : undefined,
      op: {
        op: "set_config",
        applied: !noOp,
        noOp,
        detail: `${spec.configKey}=${JSON.stringify(spec.configValue)}`,
      },
    });
  }

  if (spec.configVars !== undefined) {
    for (const [rawK, cval] of Object.entries(spec.configVars)) {
      const ckey = rawK.trim();
      if (ckey.length === 0) continue;
      checkInput(ckey, "config_var");
      const cfgRes = await worker.call("set_config", { var: ckey, value: cval });
      const noOp = cfgRes.noOp === true || cfgRes.changed === false;
      outcomes.push({
        changed: !noOp,
        noOpReason: noOp ? `set_config(${ckey}) produced no change.` : undefined,
        op: { op: "set_config", applied: !noOp, noOp, detail: `${ckey}=${JSON.stringify(cval)}` },
      });
    }
  }

  if (spec.customMods !== undefined) {
    await worker.call("set_custom_mods", { text: spec.customMods });
    outcomes.push({
      changed: true,
      op: {
        op: "set_custom_mods",
        applied: true,
        noOp: false,
        detail: `length=${spec.customMods.length}`,
      },
    });
  }

  if (spec.modEdits !== undefined) {
    for (const edit of spec.modEdits) {
      outcomes.push(await applyModEditOp(worker, edit));
    }
  }
}

export async function applySingleMutationSpec(
  worker: SnapshotWorker,
  spec: WhatIfMutationSpec,
  applyFlag: boolean,
): Promise<InternalOpOutcome[]> {
  const outcomes: InternalOpOutcome[] = [];
  if (spec.ops !== undefined) {
    if (spec.ops.length === 0) {
      throw makeNoOpError("Empty `ops` array provided to `what-if` (POE2-NO-OP).");
    }
    for (const sub of spec.ops) {
      outcomes.push(...(await applySingleMutationSpec(worker, sub, applyFlag)));
    }
  }
  await applyEquipAndTreeOps(worker, spec, applyFlag, outcomes);
  await applySkillAndConfigOps(worker, spec, outcomes);
  return outcomes;
}
