// SPDX-License-Identifier: GPL-3.0-only
import type { DaemonStatus } from "./types.js";

export {
  callDaemon,
  getDaemonStatus,
  type HttpRpcReply,
  httpPostRpc,
  stopDaemon,
} from "./client.js";
export { registerAnalysisRpcHandlers } from "./handlers_analysis.js";
export { registerRebalanceRuneRpcHandlers } from "./handlers_rebalance_rune.js";
export { DaemonManager } from "./manager.js";
export {
  acquireDaemonStartLock,
  buildDaemonSpawnCommand,
  clearDaemonBootError,
  type DaemonSpawnCommandSpec,
  guardForeignDaemonState,
  isPidAlive,
  readDaemonBootError,
  readDaemonState,
  releaseDaemonStartLock,
  removeDaemonStateIfOwned,
  resolveDaemonBootErrorPath,
  resolveDaemonHost,
  resolveDaemonIdleSec,
  resolveDaemonLockPath,
  resolveDaemonLogPath,
  resolveDaemonPort,
  resolveDaemonStatePath,
  spawnHiddenDaemon,
  writeDaemonBootError,
  writeDaemonState,
} from "./runtime.js";
export { runDaemonUntilStopped, startDaemonServer } from "./server.js";
export type {
  DaemonClientOptions,
  DaemonConfig,
  DaemonManagerOptions,
  DaemonRpcHandler,
  DaemonRpcHost,
  DaemonServerOptions,
  DaemonSlotRecord,
  DaemonStatus,
  RunningDaemonServer,
  SlotSnapshotEntry,
} from "./types.js";
export {
  createDaemonBuildSourceResolver,
  createSlotHistoryBridge,
  ensureCodeAndXml,
  extractNotesFromXmlFallback,
  type FullBuildResolutionOptions,
  parseBuildInfoFromXml,
  resolveFullPoe2BuildSource,
  wrapBridgeClientAsAnalyzerWorker,
} from "./worker_bridge.js";

export function getDaemonStubStatus(runtimeDir?: string | undefined): DaemonStatus {
  return {
    running: false,
    mode: "stub",
    runtimeDir,
  };
}
