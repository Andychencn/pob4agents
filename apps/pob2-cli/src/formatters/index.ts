import type { Envelope } from "@pob4agents/schema";

export function formatEnvelope<T>(envelope: Envelope<T>, json: boolean): string {
  if (json) {
    return `${JSON.stringify(envelope, null, 2)}\n`;
  }
  if (!envelope.ok) {
    const hintSuffix = envelope.error.hint ? `\nHint: ${envelope.error.hint}` : "";
    return `[${envelope.error.code}] ${envelope.error.message}${hintSuffix}\n`;
  }
  return `${JSON.stringify(envelope.data, null, 2)}\n`;
}

export function formatHelpText(version: string): string {
  return [
    `pob2 ${version} (TypeScript monorepo CLI scaffold)`,
    "",
    "Usage:",
    "  pob2 --help [--json]        Show this help message",
    "  pob2 --version [--json]     Show CLI version and runtime info",
    "  pob2 assets [--json]        Locate PoE2 SSOT lua/data assets",
    "  pob2 changelog [flags]      Show bundled bilingual release notes",
    "  pob2 _lua-host <args...>    Run hidden Windows LuaJIT host bridge",
    "",
  ].join("\n");
}
