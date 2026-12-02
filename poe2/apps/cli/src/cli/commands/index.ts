// SPDX-License-Identifier: GPL-3.0-only
import type { CliCommandRegistry } from "../types.js";
import { registerBuildIoCommands } from "./build/build_io.js";
import { registerCompareDiffCommands } from "./build/compare_diff.js";
import { registerImportCommand } from "./build/import_cmd.js";
import { registerInspectCommands } from "./build/inspect.js";
import { registerRebalanceCommands } from "./build/rebalance.js";
import { registerTreeCommands } from "./build/tree.js";
import { registerWhatIfCommands } from "./build/what_if.js";
import { registerCoreCommands } from "./core.js";
import { registerCraftCommands } from "./craft/craft.js";
import { registerItemCommands } from "./craft/item.js";
import { registerRegexAndRelicCommands } from "./craft/regex_relic.js";
import { registerRuneInstillCommands } from "./craft/rune_instill.js";
import { registerTabletCommands } from "./craft/tablet.js";
import { registerGroundAndDataCommands } from "./ground_data.js";
import { registerLifecycleCommands } from "./lifecycle.js";
import { DefaultCommandRegistry } from "./registry.js";
import { registerTradeCommands } from "./trade/trade.js";

export { registerBuildIoCommands } from "./build/build_io.js";
export { registerCompareDiffCommands } from "./build/compare_diff.js";
export { registerImportCommand } from "./build/import_cmd.js";
export { registerInspectCommands } from "./build/inspect.js";
export { registerRebalanceCommands } from "./build/rebalance.js";
export { registerTreeCommands } from "./build/tree.js";
export { registerWhatIfCommands } from "./build/what_if.js";
export { registerCoreCommands } from "./core.js";
export { registerCraftCommands } from "./craft/craft.js";
export { registerItemCommands } from "./craft/item.js";
export { registerRegexAndRelicCommands } from "./craft/regex_relic.js";
export { registerRuneInstillCommands } from "./craft/rune_instill.js";
export { registerTabletCommands } from "./craft/tablet.js";
export { registerGroundAndDataCommands } from "./ground_data.js";
export { registerLifecycleCommands } from "./lifecycle.js";
export { DefaultCommandRegistry } from "./registry.js";
export { registerTradeCommands } from "./trade/trade.js";

/**
 * Create the complete Stage 2B PoE2 CLI command registry with all domain command groups.
 */
export function createDefaultCommandRegistry(): CliCommandRegistry {
  const registry = new DefaultCommandRegistry();
  registerCoreCommands(registry);
  registerLifecycleCommands(registry);
  registerBuildIoCommands(registry);
  registerImportCommand(registry);
  registerInspectCommands(registry);
  registerCompareDiffCommands(registry);
  registerTreeCommands(registry);
  registerWhatIfCommands(registry);
  registerItemCommands(registry);
  registerCraftCommands(registry);
  registerRuneInstillCommands(registry);
  registerRebalanceCommands(registry);
  registerTabletCommands(registry);
  registerRegexAndRelicCommands(registry);
  registerTradeCommands(registry);
  registerGroundAndDataCommands(registry);
  return registry;
}
