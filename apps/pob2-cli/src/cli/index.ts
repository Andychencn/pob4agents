#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, EXIT_CODES, toAppError } from "@pob4agents/core";
import { locatePoe2Assets, runLuaHostCli } from "@pob4agents/lua-bridge";
import { SCHEMA_VERSION, type SuccessEnvelope } from "@pob4agents/schema";
import { formatEnvelope, formatHelpText } from "../formatters/index.js";

export const CLI_VERSION = "0.1.0";

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

const DEFAULT_IO: CliIo = {
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
};

function makeSuccess<T>(command: string, data: T): SuccessEnvelope<T> {
  return {
    ok: true,
    data,
    meta: {
      schemaVersion: SCHEMA_VERSION,
      tool: "pob2",
      command,
    },
  };
}

export function runCli(argv: readonly string[], io: CliIo = DEFAULT_IO): number {
  const first = argv[0];
  if (first === "_lua-host") {
    return runLuaHostCli(argv.slice(1));
  }

  const json = argv.includes("--json");
  const positional = argv.filter((arg) => arg !== "--json");
  const cmd = positional[0];

  if (cmd === undefined || cmd === "--help" || cmd === "-h" || cmd === "help") {
    if (json) {
      io.stdout(
        formatEnvelope(
          makeSuccess("help", {
            version: CLI_VERSION,
            commands: ["help", "version", "assets", "_lua-host"],
          }),
          true,
        ),
      );
    } else {
      io.stdout(formatHelpText(CLI_VERSION));
    }
    return EXIT_CODES.OK;
  }

  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    if (json) {
      io.stdout(
        formatEnvelope(
          makeSuccess("version", {
            name: "@pob4agents/pob2-cli",
            version: CLI_VERSION,
            runtime: "node",
            nodeVersion: process.version,
          }),
          true,
        ),
      );
    } else {
      io.stdout(`pob2 ${CLI_VERSION}\n`);
    }
    return EXIT_CODES.OK;
  }

  if (cmd === "assets") {
    try {
      const assets = locatePoe2Assets();
      io.stdout(formatEnvelope(makeSuccess("assets", assets), json));
      return EXIT_CODES.OK;
    } catch (err) {
      const appErr = toAppError(err);
      const rendered = formatEnvelope(appErr.toErrorEnvelope("assets"), json);
      if (json) {
        io.stdout(rendered);
      } else {
        io.stderr(rendered);
      }
      return appErr.exitCode;
    }
  }

  const unknownErr = new AppError(
    "POE2-INVALID-ARGS",
    "InvalidArgs",
    `Unknown command or option: ${cmd}`,
    {
      exitCode: EXIT_CODES.INVALID_ARGS,
      hint: "Run 'pob2 --help' to inspect available commands.",
    },
  );
  const rendered = formatEnvelope(unknownErr.toErrorEnvelope(cmd), json);
  if (json) {
    io.stdout(rendered);
  } else {
    io.stderr(rendered);
  }
  return unknownErr.exitCode;
}

function isDirectCliExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  try {
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectCliExecution()) {
  const code = runCli(process.argv.slice(2));
  process.exitCode = code;
}
