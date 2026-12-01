// SPDX-License-Identifier: GPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isLockfileStale, isRecord, tryBreakStaleLock } from "@pob4agents/lua-bridge";
import {
  createRuntimeDirPermissionError,
  EngineBusyError,
  EngineLockError,
  isPermissionError,
} from "./errors.js";

export const BACKUP_DIRNAME = ".bak" as const;
export const STAGING_DIRNAME = ".staging" as const;
export const LOCK_FILENAME = ".update_poe2.lock" as const;

const KEPT_MARKER = ".bak-kept";
const DISCARDED_DIRNAME = ".bak-done";
const PARTIAL_SUFFIX = ".pob2-partial";
const DEFAULT_STALE_LOCK_SEC = 600;

const heldInProcess = new Set<string>();

function normalizeLockKey(engineDir: string): string {
  const abs = path.resolve(engineDir);
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function listFilesRecursive(rootDir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(rootDir)) {
    return out;
  }
  const stack: string[] = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (dir === undefined) {
      continue;
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  }
  return out.sort();
}

export function backupFile(src: string, bak: string): void {
  const bakResolved = path.resolve(bak);
  const parent = path.dirname(bakResolved);
  fs.mkdirSync(parent, { recursive: true });
  const partial = path.join(parent, `${path.basename(bakResolved)}${PARTIAL_SUFFIX}`);
  fs.copyFileSync(src, partial);
  fs.renameSync(partial, bakResolved);
}

function finishDiscard(eng: string): void {
  fs.rmSync(path.join(eng, DISCARDED_DIRNAME), { recursive: true, force: true });
  const marker = path.join(eng, KEPT_MARKER);
  if (!fs.existsSync(marker)) {
    return;
  }
  const bakDir = path.join(eng, BACKUP_DIRNAME);
  fs.rmSync(bakDir, { recursive: true, force: true });
  if (!fs.existsSync(bakDir)) {
    try {
      fs.rmSync(marker, { force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
}

export function discardBackup(engineDir: string): void {
  const eng = path.resolve(engineDir);
  const bakDir = path.join(eng, BACKUP_DIRNAME);
  if (!fs.existsSync(bakDir)) {
    return;
  }
  try {
    fs.writeFileSync(path.join(eng, KEPT_MARKER), `${Date.now()}\n`, "utf8");
  } catch {
    try {
      fs.renameSync(bakDir, path.join(eng, DISCARDED_DIRNAME));
    } catch {
      // Ignore rename failure; finishDiscard cleans what it can.
    }
  }
  finishDiscard(eng);
}

export function unrestoredSwap(engineDir: string): string | null {
  const eng = path.resolve(engineDir);
  const bakDir = path.join(eng, BACKUP_DIRNAME);
  if (fs.existsSync(path.join(eng, KEPT_MARKER)) || !fs.existsSync(bakDir)) {
    return null;
  }
  return `An earlier PoB2 update was cut short and ${bakDir} could not be restored. Run \`pob2 stop\` and retry.`;
}

export function backupInTheWay(engineDir: string): string | null {
  const eng = path.resolve(engineDir);
  const marker = path.join(eng, KEPT_MARKER);
  if (!fs.existsSync(marker)) {
    return unrestoredSwap(eng);
  }
  const bakDir = path.join(eng, BACKUP_DIRNAME);
  const left = fs.existsSync(bakDir) ? bakDir : marker;
  return `Previous PoB2 backup artifact ${left} is still held open; close readers and retry.`;
}

export function restoreInterruptedApply(engineDir: string): number {
  const eng = path.resolve(engineDir);
  finishDiscard(eng);
  if (fs.existsSync(path.join(eng, KEPT_MARKER))) {
    return 0;
  }
  const bakDir = path.join(eng, BACKUP_DIRNAME);
  if (!fs.existsSync(bakDir)) {
    return 0;
  }
  let restored = 0;
  let complete = true;
  for (const bak of listFilesRecursive(bakDir)) {
    if (bak.endsWith(PARTIAL_SUFFIX)) {
      continue;
    }
    const rel = path.relative(bakDir, bak);
    const dst = path.join(eng, rel);
    try {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.renameSync(bak, dst);
      restored += 1;
    } catch {
      complete = false;
    }
  }
  if (complete) {
    fs.rmSync(bakDir, { recursive: true, force: true });
  }
  return restored;
}

function tryAcquireFileLock(lockPath: string, staleSec: number): string | null {
  const token = crypto.randomBytes(8).toString("hex");
  const payload = JSON.stringify({ pid: process.pid, ts: Date.now() / 1000, token });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try {
        fs.writeFileSync(fd, payload, "utf8");
      } finally {
        fs.closeSync(fd);
      }
      return token;
    } catch (err) {
      if (isPermissionError(err)) {
        throw createRuntimeDirPermissionError(lockPath, err);
      }
      const code = isRecord(err) && typeof err.code === "string" ? err.code : "";
      if (code === "EEXIST") {
        if (attempt === 0 && isLockfileStale(lockPath, staleSec) && tryBreakStaleLock(lockPath)) {
          continue;
        }
        return null;
      }
      throw new EngineLockError(`Cannot acquire PoB2 engine lock at ${lockPath}: ${String(err)}`, {
        cause: err,
      });
    }
  }
  return null;
}

function releaseFileLock(lockPath: string, token: string): void {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    if (isRecord(raw) && raw.token !== token) {
      return;
    }
    fs.rmSync(lockPath, { force: true });
  } catch {
    // Best-effort release.
  }
}

export async function withEngineUpdateLock<T>(
  engineDir: string,
  fn: () => Promise<T> | T,
  options: { readonly staleSec?: number | undefined } = {},
): Promise<T> {
  const eng = path.resolve(engineDir);
  const key = normalizeLockKey(eng);
  if (heldInProcess.has(key)) {
    return await fn();
  }

  try {
    fs.mkdirSync(eng, { recursive: true });
  } catch (err) {
    if (isPermissionError(err)) {
      throw createRuntimeDirPermissionError(eng, err);
    }
    throw new EngineLockError(`Cannot write to PoB2 engine folder ${eng}: ${String(err)}`, {
      cause: err,
    });
  }

  const lockPath = path.join(eng, LOCK_FILENAME);
  const token = tryAcquireFileLock(lockPath, options.staleSec ?? DEFAULT_STALE_LOCK_SEC);
  if (token === null) {
    throw new EngineBusyError(
      `Another pob2 process is installing or updating ${eng}; let it finish first.`,
      { details: { engineDir: eng, lockPath } },
    );
  }

  heldInProcess.add(key);
  try {
    restoreInterruptedApply(eng);
    return await fn();
  } finally {
    heldInProcess.delete(key);
    releaseFileLock(lockPath, token);
  }
}

export function recoverIdleEngine(
  engineDir: string,
  options: { readonly staleSec?: number | undefined } = {},
): number {
  const eng = path.resolve(engineDir);
  if (!fs.existsSync(path.join(eng, BACKUP_DIRNAME))) {
    return 0;
  }
  const key = normalizeLockKey(eng);
  if (heldInProcess.has(key)) {
    return 0;
  }
  const lockPath = path.join(eng, LOCK_FILENAME);
  let token: string | null = null;
  try {
    token = tryAcquireFileLock(lockPath, options.staleSec ?? DEFAULT_STALE_LOCK_SEC);
  } catch {
    return 0;
  }
  if (token === null) {
    return 0;
  }
  try {
    return restoreInterruptedApply(eng);
  } finally {
    releaseFileLock(lockPath, token);
  }
}
