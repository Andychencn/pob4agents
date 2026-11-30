#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, EXIT_CODES, formatChangelogText, toAppError } from "@pob4agents/core";
import { locatePoe2Assets, runLuaHostCli } from "@pob4agents/lua-bridge";
import { SCHEMA_VERSION, type SuccessEnvelope } from "@pob4agents/schema";
import { formatEnvelope, formatHelpText } from "../formatters/index.js";
import {
  consumeStartupChangelogNotice,
  executeChangelogCommand,
  shouldRunStartupChangelogNotice,
} from "./changelog.js";

export const CLI_VERSION = "0.1.0";

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

export interface CliRunOptions {
  readonly env?: Readonly<NodeJS.ProcessEnv> | undefined;
  readonly version?: string | undefined;
  readonly runtimeDir?: string | undefined;
  readonly assetsDir?: string | undefined;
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

function writeAppError(err: unknown, command: string, json: boolean, io: CliIo): number {
  const appErr = toAppError(err);
  const rendered = formatEnvelope(appErr.toErrorEnvelope(command), json);
  if (json) {
    io.stdout(rendered);
  } else {
    io.stderr(rendered);
  }
  return appErr.exitCode;
}

function extractSubcommandArgs(argv: readonly string[], cmd: string): readonly string[] {
  const idx = argv.indexOf(cmd);
  if (idx === -1) {
    return argv;
  }
  return [...argv.slice(0, idx), ...argv.slice(idx + 1)];
}

function dispatchCommand(
  cmd: string | undefined,
  argv: readonly string[],
  json: boolean,
  version: string,
  io: CliIo,
  options: CliRunOptions,
): number {
  if (cmd === undefined || cmd === "--help" || cmd === "-h" || cmd === "help") {
    if (json) {
      io.stdout(
        formatEnvelope(
          makeSuccess("help", {
            version,
            commands: ["help", "version", "assets", "changelog", "_lua-host"],
          }),
          true,
        ),
      );
    } else {
      io.stdout(formatHelpText(version));
    }
    return EXIT_CODES.OK;
  }

  if (cmd === "--version" || cmd === "-v" || cmd === "version") {
    if (json) {
      io.stdout(
        formatEnvelope(
          makeSuccess("version", {
            name: "@pob4agents/pob2-cli",
            version,
            runtime: "node",
            nodeVersion: process.version,
          }),
          true,
        ),
      );
    } else {
      io.stdout(`pob2 ${version}\n`);
    }
    return EXIT_CODES.OK;
  }

  if (cmd === "assets") {
    try {
      const assets = locatePoe2Assets({
        assetsDir: options.assetsDir,
        env: options.env,
      });
      io.stdout(formatEnvelope(makeSuccess("assets", assets), json));
      return EXIT_CODES.OK;
    } catch (err) {
      return writeAppError(err, "assets", json, io);
    }
  }

  if (cmd === "changelog") {
    try {
      const subArgs = extractSubcommandArgs(argv, "changelog");
      const result = executeChangelogCommand(subArgs, version, {
        env: options.env,
        runtimeDir: options.runtimeDir,
        assetsDir: options.assetsDir,
      });
      if (result.json) {
        io.stdout(formatEnvelope(makeSuccess("changelog", result.payload), true));
      } else {
        io.stdout(`${formatChangelogText(result.payload)}\n`);
      }
      return EXIT_CODES.OK;
    } catch (err) {
      return writeAppError(err, "changelog", json, io);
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
  return writeAppError(unknownErr, cmd, json, io);
}

export function runCli(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO,
  options: CliRunOptions = {},
): number {
  const first = argv[0];
  if (first === "_lua-host") {
    return runLuaHostCli(argv.slice(1));
  }

  const version = options.version ?? CLI_VERSION;
  const json = argv.includes("--json");
  const positional = argv.filter((arg) => arg !== "--json" && arg !== "--quiet" && arg !== "-q");
  const cmd = positional[0];

  const exitCode = dispatchCommand(cmd, argv, json, version, io, options);

  if (shouldRunStartupChangelogNotice(cmd, argv, exitCode)) {
    const notice = consumeStartupChangelogNotice({
      currentVersion: version,
      env: options.env,
      runtimeDir: options.runtimeDir,
      assetsDir: options.assetsDir,
    });
    if (notice !== null) {
      io.stdout(`\n${notice}\n`);
    }
  }

  return exitCode;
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
