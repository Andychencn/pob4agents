// SPDX-License-Identifier: GPL-3.0-only
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isRecord } from "@pob4agents/lua-bridge";
import { createRuntimeDirPermissionError, isPermissionError } from "./errors.js";

export interface AtomicWriteOptions {
  readonly mode?: number | undefined;
  readonly ensureTrailingNewline?: boolean | undefined;
  readonly guardRuntimePermission?: boolean | undefined;
}

export function readJsonRecord(filePath: string): Record<string, unknown> | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return isRecord(raw) ? raw : null;
  } catch {
    return null;
  }
}

export interface WritableDirFsOps {
  readonly mkdirSync?: (
    target: string,
    opts: { recursive: true; mode?: number | undefined },
  ) => void;
  readonly writeFileSync?: (target: string, data: string, opts: { flag: "wx" }) => void;
  readonly rmSync?: (target: string, opts: { force: true }) => void;
}

export function ensureWritableDir(
  dirPath: string,
  options: {
    readonly mode?: number | undefined;
    readonly checkWrite?: boolean | undefined;
    readonly fsOps?: WritableDirFsOps | undefined;
  } = {},
): string {
  const resolved = path.resolve(dirPath);
  const mkdirFn =
    options.fsOps?.mkdirSync ??
    ((target: string, opts: { recursive: true; mode?: number | undefined }) => {
      if (opts.mode !== undefined) {
        fs.mkdirSync(target, { recursive: true, mode: opts.mode });
      } else {
        fs.mkdirSync(target, { recursive: true });
      }
    });
  const writeFn =
    options.fsOps?.writeFileSync ??
    ((target: string, data: string, opts: { flag: "wx" }) => {
      fs.writeFileSync(target, data, opts);
    });
  const rmFn =
    options.fsOps?.rmSync ??
    ((target: string, opts: { force: true }) => {
      fs.rmSync(target, opts);
    });

  try {
    mkdirFn(resolved, { recursive: true, mode: options.mode });
    if (options.checkWrite) {
      const probeFile = path.join(
        resolved,
        `.pob2-write-probe.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`,
      );
      writeFn(probeFile, "", { flag: "wx" });
      rmFn(probeFile, { force: true });
    }
    return resolved;
  } catch (err) {
    if (isPermissionError(err)) {
      throw createRuntimeDirPermissionError(resolved, err);
    }
    throw err;
  }
}

function renameWithRetry(src: string, dst: string): void {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      fs.renameSync(src, dst);
      return;
    } catch (err) {
      lastErr = err;
      const code = isRecord(err) && typeof err.code === "string" ? err.code : "";
      const retryable = code === "EBUSY" || (process.platform === "win32" && code === "EPERM");
      if (!retryable || attempt >= 2) {
        throw err;
      }
    }
  }
  throw lastErr;
}

export function atomicWriteText(
  filePath: string,
  content: string,
  options: AtomicWriteOptions = {},
): void {
  const resolved = path.resolve(filePath);
  const parent = path.dirname(resolved);
  const guardPerm = options.guardRuntimePermission ?? true;
  const nonce = crypto.randomBytes(4).toString("hex");
  const tmpPath = path.join(parent, `.${path.basename(resolved)}.${process.pid}.${nonce}.tmp`);
  const payload =
    options.ensureTrailingNewline && !content.endsWith("\n") ? `${content}\n` : content;

  try {
    fs.mkdirSync(parent, { recursive: true });
    const writeOpts: fs.WriteFileOptions =
      options.mode !== undefined
        ? { encoding: "utf8", mode: options.mode, flag: "wx" }
        : { encoding: "utf8", flag: "wx" };
    fs.writeFileSync(tmpPath, payload, writeOpts);
    if (options.mode !== undefined && process.platform !== "win32") {
      try {
        fs.chmodSync(tmpPath, options.mode);
      } catch {
        // Non-fatal chmod fallback.
      }
    }
    renameWithRetry(tmpPath, resolved);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Best-effort temp cleanup.
    }
    if (guardPerm && isPermissionError(err)) {
      throw createRuntimeDirPermissionError(resolved, err);
    }
    throw err;
  }
}

export function atomicWriteJson(
  filePath: string,
  payload: unknown,
  options: AtomicWriteOptions & { readonly indent?: number | undefined } = {},
): void {
  const indent = options.indent ?? 2;
  const serialized = JSON.stringify(payload, null, indent);
  if (serialized === undefined) {
    return;
  }
  atomicWriteText(filePath, serialized, {
    ...options,
    ensureTrailingNewline: options.ensureTrailingNewline ?? true,
  });
}
