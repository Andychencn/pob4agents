// SPDX-License-Identifier: GPL-3.0-only
import type { CliCommandRegistry } from "../types.js";
import { registerBuildIoCommands } from "./build_io.js";
import { registerCompareDiffCommands } from "./compare_diff.js";
import { registerCoreCommands } from "./core.js";
import { registerCraftCommands } from "./craft.js";
import { registerGroundAndDataCommands } from "./ground_data.js";
import { registerImportCommand } from "./import_cmd.js";
import { registerInspectCommands } from "./inspect.js";
import { registerItemCommands } from "./item.js";
import { registerLifecycleCommands } from "./lifecycle.js";
import { registerRebalanceCommands } from "./rebalance.js";
import { registerRegexAndRelicCommands } from "./regex_relic.js";
import { DefaultCommandRegistry } from "./registry.js";
import { registerRuneInstillCommands } from "./rune_instill.js";
import { registerTabletCommands } from "./tablet.js";
import { registerTradeCommands } from "./trade.js";
import { registerTreeCommands } from "./tree.js";
import { registerWhatIfCommands } from "./what_if.js";

export { registerBuildIoCommands } from "./build_io.js";
export { registerCompareDiffCommands } from "./compare_diff.js";
export { registerCoreCommands } from "./core.js";
export { registerCraftCommands } from "./craft.js";
export { registerGroundAndDataCommands } from "./ground_data.js";
export { registerImportCommand } from "./import_cmd.js";
export { registerInspectCommands } from "./inspect.js";
export { registerItemCommands } from "./item.js";
export { registerLifecycleCommands } from "./lifecycle.js";
export { registerRebalanceCommands } from "./rebalance.js";
export { registerRegexAndRelicCommands } from "./regex_relic.js";
export { DefaultCommandRegistry } from "./registry.js";
export { registerRuneInstillCommands } from "./rune_instill.js";
export { registerTabletCommands } from "./tablet.js";
export { registerTradeCommands } from "./trade.js";
export { registerTreeCommands } from "./tree.js";
export { registerWhatIfCommands } from "./what_if.js";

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
