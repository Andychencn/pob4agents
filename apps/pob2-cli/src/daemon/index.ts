export interface DaemonConfig {
  readonly runtimeDir: string;
  readonly idleTimeoutSec: number;
  readonly workerCount: number;
}

export interface DaemonStatus {
  readonly running: boolean;
  readonly mode: "stub";
  readonly runtimeDir?: string | undefined;
}

export function getDaemonStubStatus(runtimeDir?: string | undefined): DaemonStatus {
  return {
    running: false,
    mode: "stub",
    runtimeDir,
  };
}
