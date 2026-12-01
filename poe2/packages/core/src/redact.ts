// SPDX-License-Identifier: GPL-3.0-only
const URL_USERINFO_SECRET_RE = /:\/\/[^/@\s]+@/g;
const POESESSID_RE = /\b(POESESSID)=([A-Za-z0-9]+)/gi;
const OTHER_COOKIE_SECRET_RE =
  /\b(POE_CN_SESSID|cf_clearance)=(?:"[^\r\n"]*"|'[^\r\n']*'|[^;\s"'<>]+)/gi;
const AUTH_HEADER_RE =
  /(\b(?:Authorization|Proxy-Authorization|X-PoB2?-Token)["']?\s*[:=]\s*["']?)(?:(?:Bearer|Basic|Token)\s+)?[^\s,;"'<>}]+/gi;
const BEARER_RE = /\bBearer\s+[^\s,;"'<>]+/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * `#TG-TS2` safe URL credential redactor:
 * Uses `try/catch` + regex (`://[^/@\s]+@` -> `://***@`), NEVER calling bare `new URL()`,
 * so malformed ports (`:notaport`, `:99999`) or invalid host syntax never throw `TypeError`.
 */
export function redactUrlCredentials(text: string): string {
  if (text.length === 0) {
    return "";
  }
  try {
    return text.replace(URL_USERINFO_SECRET_RE, "://***@");
  } catch {
    return "<REDACTED>";
  }
}

/**
 * `#TG-TS2` safe secret & proxy-credential redactor:
 * - Redacts URL userinfo (`://user:pass@` -> `://***@`) without calling `new URL()`.
 * - Redacts `POESESSID=[A-Za-z0-9]+` -> `POESESSID=<REDACTED>`.
 * - Redacts CN session cookies, Cloudflare clearance cookies, auth headers, and optional caller secrets.
 * - Wrapped in `try/catch` so malformed URLs/ports (`:notaport`, `:99999`) never throw `TypeError`.
 */
export function redactSecrets(text: string, extraSecrets: readonly string[] = []): string {
  if (text.length === 0) {
    return "";
  }
  try {
    let cleaned = text;

    const uniqueSecrets = [
      ...new Set(extraSecrets.map((s) => s.trim()).filter((s) => s.length >= 6)),
    ].sort((a, b) => b.length - a.length);
    for (const secret of uniqueSecrets) {
      cleaned = cleaned.replace(new RegExp(escapeRegExp(secret), "g"), "<REDACTED>");
    }

    cleaned = cleaned.replace(URL_USERINFO_SECRET_RE, "://***@");
    cleaned = cleaned.replace(POESESSID_RE, "$1=<REDACTED>");
    cleaned = cleaned.replace(OTHER_COOKIE_SECRET_RE, "$1=<REDACTED>");
    cleaned = cleaned.replace(AUTH_HEADER_RE, "$1<REDACTED>");
    cleaned = cleaned.replace(BEARER_RE, "Bearer <REDACTED>");
    return cleaned;
  } catch {
    return "<REDACTED>";
  }
}
