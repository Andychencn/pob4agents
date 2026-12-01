// SPDX-License-Identifier: GPL-3.0-only
import crypto from "node:crypto";

export const RELEASE_PUBLIC_KEYS: readonly string[] = [
  "fvwea+k3NZ54EzRFCoMYgvZLy3XTkKGXxo2UPmsNZIM=",
] as const;

export const SUMS_NAME = "SHA256SUMS.txt" as const;
export const SIG_NAME = "SHA256SUMS.txt.sig" as const;

// ASN.1 SPKI DER prefix for raw 32-byte Ed25519 public key (RFC 8410).
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function decodeStrictBase64(text: string, expectedLength: number): Buffer | null {
  const trimmed = text.trim();
  if (trimmed.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed) || trimmed.length % 4 !== 0) {
    return null;
  }
  const raw = Buffer.from(trimmed, "base64");
  if (raw.length !== expectedLength) {
    return null;
  }
  if (raw.toString("base64") !== trimmed) {
    return null;
  }
  return raw;
}

/**
 * Verify an Ed25519 signature using `node:crypto` `verify` against a raw 32-byte public key.
 */
export function ed25519Verify(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (publicKey.byteLength !== 32 || signature.byteLength !== 64) {
    return false;
  }
  try {
    const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKey)]);
    const keyObj = crypto.createPublicKey({ key: spkiDer, format: "der", type: "spki" });
    return crypto.verify(null, Buffer.from(message), keyObj, Buffer.from(signature));
  } catch {
    return false;
  }
}

/**
 * Return true when base64 `sigText` is a valid Ed25519 signature over `sums`
 * under at least one key in `keys` (defaults to `RELEASE_PUBLIC_KEYS`).
 */
export function verifySums(
  sums: Uint8Array | string,
  sigText: string,
  keys: readonly string[] = RELEASE_PUBLIC_KEYS,
): boolean {
  const signature = decodeStrictBase64(sigText, 64);
  if (signature === null) {
    return false;
  }
  const payload = typeof sums === "string" ? Buffer.from(sums, "utf8") : Buffer.from(sums);
  for (const keyB64 of keys) {
    const publicKey = decodeStrictBase64(keyB64, 32);
    if (publicKey !== null && ed25519Verify(publicKey, payload, signature)) {
      return true;
    }
  }
  return false;
}

export function parseSha256Sums(sumsText: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of sumsText.split(/\r?\n/)) {
    const idx = rawLine.indexOf("  ");
    if (idx < 0) {
      continue;
    }
    const digest = rawLine.slice(0, idx).trim().toLowerCase();
    const name = rawLine
      .slice(idx + 2)
      .replace(/^\*/, "")
      .trim();
    if (/^[0-9a-f]{64}$/.test(digest) && name.length > 0) {
      out[name] = digest;
    }
  }
  return out;
}
