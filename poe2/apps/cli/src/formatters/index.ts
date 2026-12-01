// SPDX-License-Identifier: GPL-3.0-only
import { redactSecrets } from "@pob4agents/core";
import type { Envelope } from "@pob4agents/schema";
import { createDefaultCommandRegistry } from "../cli/commands/index.js";

export function formatEnvelope<T>(envelope: Envelope<T>, json: boolean): string {
  if (json) {
    return `${redactSecrets(JSON.stringify(envelope, null, 2))}\n`;
  }
  if (!envelope.ok) {
    const hintSuffix = envelope.error.hint ? `\nHint: ${envelope.error.hint}` : "";
    return `${redactSecrets(`[${envelope.error.code}] ${envelope.error.message}${hintSuffix}`)}\n`;
  }
  return `${redactSecrets(JSON.stringify(envelope.data, null, 2))}\n`;
}

export function formatHelpText(version: string): string {
  return `${createDefaultCommandRegistry().formatFullHelp(version)}\n`;
}
