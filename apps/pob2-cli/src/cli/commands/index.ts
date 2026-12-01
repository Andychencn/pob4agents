import type { CliCommandRegistry } from "../types.js";
import { registerCoreCommands } from "./core.js";
import { registerCraftCommands } from "./craft.js";
import { registerLifecycleCommands } from "./lifecycle.js";
import { registerRebalanceCommands } from "./rebalance.js";
import { registerRegexAndRelicCommands } from "./regex_relic.js";
import { DefaultCommandRegistry } from "./registry.js";
import { registerTabletCommands } from "./tablet.js";

export { registerCoreCommands } from "./core.js";
export { registerCraftCommands } from "./craft.js";
export { registerLifecycleCommands } from "./lifecycle.js";
export { registerRebalanceCommands } from "./rebalance.js";
export { registerRegexAndRelicCommands } from "./regex_relic.js";
export { DefaultCommandRegistry } from "./registry.js";
export { registerTabletCommands } from "./tablet.js";

/**
 * Create the modular CLI command registry with all Stage-1-ready command groups.
 * Stage 2B can attach `importers` and `analyzer` commands via `registry.register(...)`
 * without refactoring the router or existing command modules.
 */
export function createDefaultCommandRegistry(): CliCommandRegistry {
  const registry = new DefaultCommandRegistry();
  registerCoreCommands(registry);
  registerLifecycleCommands(registry);
  registerCraftCommands(registry);
  registerTabletCommands(registry);
  registerRegexAndRelicCommands(registry);
  registerRebalanceCommands(registry);
  return registry;
}
