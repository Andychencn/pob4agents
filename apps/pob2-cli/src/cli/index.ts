#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AppError, createOutputValveTracker, EXIT_CODES, redactSecrets } from "@pob4agents/core";
import { isRunningAsSea, runLuaHostCli } from "@pob4agents/lua-bridge";
import { parseGlobalArgs } from "./args.js";
import {
  consumeStartupChangelogNotice,
  resolveRuntimeDir,
  shouldRunStartupChangelogNotice,
} from "./changelog.js";
import { createDefaultCommandRegistry } from "./commands/index.js";
import { emitCliError } from "./output.js";
import type { CliCommandContext, CliCommandRegistry, CliIo, CliRunOptions } from "./types.js";

export const CLI_VERSION = "0.1.0";

const DEFAULT_IO: CliIo = {
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
};

export async function runCli(
  argv: readonly string[],
  io: CliIo = DEFAULT_IO,
  options: CliRunOptions = {},
  registry: CliCommandRegistry = createDefaultCommandRegistry(),
): Promise<number> {
  const first = argv[0];
  if (first === "_lua-host") {
    return runLuaHostCli(argv.slice(1));
  }

  const env = options.env ?? process.env;
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const version = options.version ?? CLI_VERSION;
  const runtimeDir =
    options.runtimeDir !== undefined
      ? path.resolve(options.runtimeDir)
      : resolveRuntimeDir(env, options.platform ?? process.platform, options.homeDir);
  const outputValveTracker = options.outputValveTracker ?? createOutputValveTracker();

  let parsed: ReturnType<typeof parseGlobalArgs>;
  try {
    parsed = parseGlobalArgs(argv);
  } catch (err) {
    const wantsJson = argv.includes("--json");
    const compact = argv.includes("--compact");
    return emitCliError(err, {
      flags: {
        json: wantsJson,
        compact,
        fields: undefined,
        section: undefined,
        outPath: undefined,
        offline: false,
        quiet: false,
        help: false,
        version: false,
      },
      io,
    });
  }

  const { flags } = parsed;
  let effectiveCommand = parsed.command;
  let effectiveSubArgs = parsed.subArgs;

  if (flags.version && effectiveCommand === undefined) {
    effectiveCommand = "version";
    effectiveSubArgs = [];
  } else if (flags.help) {
    if (effectiveCommand !== undefined && effectiveCommand !== "help") {
      effectiveSubArgs = [effectiveCommand, ...effectiveSubArgs.filter((a) => !a.startsWith("-"))];
    }
    effectiveCommand = "help";
  } else if (effectiveCommand === undefined) {
    effectiveCommand = "help";
    effectiveSubArgs = [];
  }

  const ctx: CliCommandContext = {
    command: effectiveCommand,
    rawArgv: argv,
    subArgs: effectiveSubArgs,
    flags,
    version,
    io,
    options,
    env,
    cwd,
    runtimeDir,
    outputValveTracker,
    registry,
  };

  let exitCode: number;
  try {
    const def = registry.get(effectiveCommand);
    if (def === undefined) {
      throw new AppError(
        "POE2-INVALID-ARGS",
        "InvalidArgs",
        `Unknown command or option: ${effectiveCommand}`,
        {
          exitCode: EXIT_CODES.INVALID_ARGS,
          hint: "Run 'pob2 --help' to inspect available commands.",
        },
      );
    }
    exitCode = await def.handler(ctx);
  } catch (err) {
    exitCode = emitCliError(err, ctx);
  }

  if (
    !flags.quiet &&
    !flags.json &&
    !flags.compact &&
    flags.outPath === undefined &&
    shouldRunStartupChangelogNotice(effectiveCommand, argv, exitCode)
  ) {
    const notice = consumeStartupChangelogNotice({
      currentVersion: version,
      env,
      runtimeDir,
      assetsDir: options.assetsDir,
    });
    if (notice !== null) {
      io.stdout(`\n${redactSecrets(notice)}\n`);
    }
  }

  return exitCode;
}

function isDirectCliExecution(): boolean {
  if (isRunningAsSea()) {
    return true;
  }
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
  void runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

export type { CliIo, CliRunOptions } from "./types.js";
