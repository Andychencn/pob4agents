# Architecture (PoE2 TypeScript `pob2`)

How the pure TypeScript `pob2` (`poe2/assets/`, `poe2/packages/`, `poe2/apps/cli/`, `poe2/tools/`) is built and the contracts it keeps. `pob2` ships as a standalone 5-platform Node SEA binary (the legacy Python implementation and PyPI `pob4agents2` are retired; [../tools/golden-parity/CONTRACT.md](../tools/golden-parity/CONTRACT.md) is the normative CLI/JSON contract). Read this before changing TypeScript code; [../AGENTS.md](../AGENTS.md) holds the PoE2 working rules and [../../AGENTS.md](../../AGENTS.md) the repo-wide ones. When this doc and the code disagree, the code wins and this doc gets fixed in the same change.

## How a command runs

```text
pob2 <command>  (apps/cli/src/cli/index.ts: `_lua-host` dispatched before any parsing; hand-rolled args.ts; DefaultCommandRegistry)
  -> daemon on 127.0.0.1, POST /rpc {action, params} with X-PoB2-Token  (apps/cli/src/daemon/, L3)
    -> BridgePool: one engine child process per build slot, NDJSON over stdin/stdout  (@pob4agents/lua-bridge, L1)
      -> Windows: `pob2 _lua-host <headless_runner.lua> <gameDir> <bridge.lua>`, loading PoE2/lua51.dll through koffi (pob-zh.exe is never used)
         macOS / Linux: pinned LuaJIT 2460b3f + lua-utf8 0.1.6 (`<execDir>/runtime/bin/luajit` in POSIX SEA or `<engine>/bin/luajit`) running the same headless_runner.lua, which boots PoB2 and loads PobTools-zh's Data/bridge/bridge.lua
```

- **Parsing.** `cli/args.ts` takes the global flags from any position and the first bare word as the command; each command parses its own flags with `parseSubFlags`, and an unknown flag is `POE2-INVALID-ARGS`. `--help` becomes `help <cmd>`, `--version` alone becomes `version`. `cli/commands/index.ts` registers the 16 command modules; subcommands dispatch inside each handler. `uniques` and `rank-instill` answer `POE2-CLI-MIGRATION` with their replacement.
- **Daemon.** `daemon/client.ts` `callDaemon` reads `<runtime>/daemon_poe2.json` (`{game: "poe2", pid, host, port, token, started_at, pob_dir}`, written atomically with mode `0600`). A dead pid, a `401/403/404` or a refused connection deletes the file and starts a new daemon; a file that says `game: "poe1"` is refused. A first use starts the hidden `pob2 _daemon` (the SEA binary itself, or `node <cli/index.js>`) under `daemon_poe2.lock` (`O_EXCL`, stale after 70 s), polling up to 20 s and reading `daemon_poe2_boot_error.json` for an early failure. Windows spawns it with `CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB` and never `DETACHED_PROCESS`; POSIX detaches it with output in `daemon_poe2.log`. Session cookies are stripped from its environment. `pob2 serve` runs it in the foreground without the idle shutdown; otherwise it exits after `POB2_DAEMON_IDLE_SEC` (1800 s) idle.
- **Server.** `daemon/server.ts` binds `127.0.0.1` on an ephemeral port, compares a 32-byte random token in constant time, and rejects bodies over 16 MiB, JSON nested deeper than 32 (`POE2-PROTOCOL-MAX-DEPTH`), NUL bytes (`POE2-PROTOCOL-NUL-BYTE`) and a PoE1 `X-PoB-Token` (`403`, `POE2-CROSS-GAME-HEADER`). A fault with exit code `5` or more is HTTP `500`, any other error `400`.
- **Actions.** `daemon/manager.ts` handles lifecycle and slots (`ping`, `status`, `stop`, `lang`, `load`, `undo`, `redo`, `bridge_rpc`, `update`, `craft_mdp`, `relic_2d`); `handlers_analysis.ts` the reads and what-if (`summary`, `audit`, `diagnose`, `compare`, `diff`, `items`, `skills`, `config`, `tree*`, `what_if`, `item_ablate`, `item_db`, `export`, `notes`); `handlers_rebalance_rune.ts` the solvers that need the engine (`rune_rank`, `rank_instill`, `fix_gaps`, `spirit`, `craft_for_slot`, `rpc`).
- **Slots.** Each named slot (`^[a-zA-Z0-9._-]{1,48}$`, lower-cased; `main` and `compare` exist from the start) has its own engine child behind an `AsyncMutex`, plus an anonymous lease pool of 2 workers. Undo and redo keep up to 30 steps in the daemon's memory and end with it: nothing persists a slot across a daemon restart.
- **CPU pool.** `workers/cpu_pool.ts` runs CPU-heavy pure work (`craft_mdp`, `relic_2d`) on `node:worker_threads`, one worker started on demand.
- **Offline commands.** `ground` (without `--verify`), `data`, `craft`, `regex`, `relic`, `tablet inspect|regex`, `rune list|inspect`, `instill lookup|bridge`, `import` (without `--load`), `help`, `version`, `about`, `assets`, `lang`, `changelog` and `setup` never start the daemon. `lang` best-effort sends a live-switch RPC if a daemon is already running; `ground --verify` and `tablet plan` (when `--build-summary` and `--build` are omitted) reuse an already-running daemon if present without starting one. `trade recommend`, `trade link --slot`, `rune rank`, `instill rank` and `craft for-slot` use a daemon only when one is already running and otherwise answer from an offline heuristic with a `[live-eval-degraded]` note. `bootstrap` and `update` run the updater in the CLI process.
- **Output.** `cli/output.ts` wraps every answer in `{ok: true, game: "poe2", ...}`, applies `--fields` / `--section`, and redacts secrets from JSON. An `AppError` becomes `{ok: false, game, errorKind, code, error, hint?, remediation?, equivalentCommand?, ruleId?, details?}`, on stdout with `--json` and as `[CODE] message` plus `Hint:` on stderr otherwise. `normalizeCliExitCode` folds every exit code into `0`, `1` or `5`.

## Packages and layers

`poe2/` is a pnpm workspace of 8 libraries, the CLI and 3 tools. A package depends only on the edges in `PACKAGE_DAG_ALLOWLIST` (`tools/arch-lint/src/types.ts`, the authoritative list), through `@pob4agents/*` dependencies, never relative paths into another package, and with no cycles.

| Layer | Package | Allowed workspace deps | Role |
|---|---|---|---|
| L0 | `schema` | none (`zod` only) | Zod DTOs and JSON Schema export: the envelope (`GAME_ID`, `SCHEMA_VERSION`), `ERROR_CODES` / `ERROR_CATEGORIES`, craft, daemon state, trade (`z.literal("securable")`), tablet, fingerprints |
| L0 | `core` | `schema` | `AppError` and `EXIT_CODES`; game identity (`POB2_ENV_KEYS`, `TOKEN_HEADER`, classes, tree versions); cross-game and stale-base `guardrails/`; `foldHan`; `redact`; the input guard, output valve and `--fields` projection; share-code codec and zlib; the `BridgeTransport` interface |
| L1 | `craft` | `schema`, `core` | Crafting: mod pool and probabilities, Bellman MDP, base catalog and localisation, item-text parsing, legality, sweetspot, price book |
| L1 | `solvers` | `schema`, `core`, `craft` | Optimisers: `fix-gaps`, Spirit knapsack, runes and attributes (`rebalance/`), tree Steiner / prune / wheels / weapon sets, rune ranking, relic exact cover, `<=50`-character regex set cover, tablet plan and inspect |
| L1 | `lua-bridge` | `schema`, `core`, `koffi` | The engine host, `BridgeClient` / `BridgePool`, CoW snapshots and transactions, `locatePoe2Assets()` |
| L1 | `updater` | `schema`, `core`, `lua-bridge` | Engine bootstrap and update, runtime / engine / cache dirs, locale config, changelog state |
| L2 | `importers` | `schema`, `core`, `lua-bridge`, `updater` | Build import (`build_import/`), offline game data and `ground` (`game_data/`), HTTP with proxy and rate limits (`http/`), Trade2 (`trade/`), tablet metadata; `./pure` is an isomorphic subpath |
| L2 | `analyzer` | `schema`, `core`, `craft`, `solvers`, `lua-bridge`, `importers` | Engine-backed analysis: inspect, deep audit, compare, tree diff, what-if, live evaluation, jewel radar, the craft orchestrator |
| L3+L4 | `apps/cli` (`@pob4agents/pob2-cli`) | `packages/*` only | CLI, daemon, CPU worker pool, formatters, clipboard, `setup`, SEA build |

- `schema`, `core`, `craft` and `solvers` are pure isomorphic: their `src/` uses no `node:*` or bare Node built-ins, `koffi`, clipboard packages, `process`, `Buffer`, `__dirname`, `__filename`, `navigator.clipboard` or host globals. I/O goes in `lua-bridge`, `updater`, `importers` or `apps/cli`, or is injected.
- Only `lua-bridge` depends on or imports `koffi`. OS clipboard access lives only in `apps/cli/src/cli/clipboard.ts`.
- `tools/arch-lint`, `tools/data-pipeline` and `tools/golden-parity` depend on no workspace package, and nothing depends on them.

## Engine and paths

**Hosting** (`lua-bridge/src/engine_command.ts`, `buildEngineLaunchSpec`) picks one backend: `win-lua-host` (the CLI re-executes itself as `_lua-host`, which preloads the sibling CRT DLLs, binds 15 Lua C symbols of `PoE2/lua51.dll` through koffi and runs `headless_runner.lua`; `POB2_LUA51_DLL` overrides the DLL), `posix-pinned-luajit` (`POB2_LUAJIT`, else `<engine>/bin/luajit`, `<dirname(engine)>/bin/luajit`, or `<dirname(execPath)>/runtime/bin/luajit` shipped inside POSIX SEA bundles; never an arbitrary `luajit` on `PATH`), or `custom-cmd` (`POB2_ENGINE_CMD`, with `{engine_dir}`, `{game_dir}`, `{data_dir}`, `{bridge_lua}` and `{runner_lua}` filled in). The child gets `POB_GAME=poe2`, `POB2_READONLY_GAME_DIR=1`, its own user dir `<runtime>/pob2_user[_<slot>]` and the display language, and never a session cookie.

**Bridge protocol** (`bridge_client.ts`, `bridge_protocol.ts`). Requests are `{id, method, params}` lines; replies `{id, ok | error, result}`; a line with `event` is an event. Start-up waits for the `gate_result` (must be ok) and `hello` events within 30 s, then calls `version` and keeps `caps` (`localeSwitch`, `cowSnapshot`, `directCalc`, `clearDerivedCache`). A request times out after 20 s (35 s for `node_power`, `gem_search`, `import_code`), and a timeout kills the child. Any child exit, error or broken pipe fails every pending call; `ensureReadyWithAutoRespawn` restarts the child at most twice and re-imports the last good build code, and `generation` counts launches. A load into a slot that already holds a build recycles the worker first.

**Snapshots** (`lua-bridge/src/snapshot/`). A `BuildTransaction` (scope `ACTIVE_SETS` by default) takes an in-memory `cow_snapshot` when the engine advertises `caps.cowSnapshot` and the edit will not be committed, keeping an exported code as a fallback; otherwise it checkpoints with the exported code. A restore runs `cow_restore`, and on failure or a changed `generation` re-imports the fallback code and reports `restoreFallback`; afterwards it flushes derived stats (`Tribute`, `Devotion`) with `clear_derived_cache`. `verify.ts` compares digests of `get_stats`, `get_sidebar`, `get_build_info` and `get_build_header` to prove a what-if left no drift.

**Bootstrap and update** (`@pob4agents/updater`). `pob2 bootstrap` takes PoB2's runtime files listed in its `manifest.xml` (`PathOfBuilding-PoE2`, `master`), only `Data/bridge/`, `Data/poe2/zh-rCN/`, `Data/poe2/zh-rTW/` and `translations_version.json` from the PobTools-zh release, and on Windows the Win32 runtime DLLs, or seeds offline with `--from-dir`. A `<= 5 s` connectivity precheck runs first. Every manifest file is SHA-1 checked (newline-tolerant), the PobTools zip by SHA-256 and extracted safely, and the POSIX LuaJIT and lua-utf8 sources by pinned SHA-256. `updater/src/signature.ts` runs fail-closed Ed25519 signature verification against `SHA256SUMS.txt` / `.sig` in both `bootstrap` (`--from-dir`, online `manifest.xml` and `PobTools` archives) and `update`, never downgrading `SignatureVerificationError` into `degraded_network_error`. Files stage in `<engine>/.staging` and swap in with the old ones in `<engine>/.bak`, under `<engine>/.update_poe2.lock` (stale after 600 s); a failed gate rolls back, and an interrupted swap is restored by the next run. `pob2 update` uses the manifest `ETag`; its states are `up_to_date`, `updated`, `degraded_network_error`, `degraded_gate_rollback` and `bootstrap_missing`, saved in `update_state.json`. `POB2_SOURCE=gitcode` reads the release channel from GitCode, and `POB2_GITHUB_MIRROR` (validated: no query, fragment or bad port) prefixes `github.com` and `raw.githubusercontent.com` downloads.

**Directories.**

- Runtime: `POB2_RUNTIME_DIR`, else `%LOCALAPPDATA%\pob4agents2` on Windows, `${XDG_DATA_HOME:-~/.local/share}/pob4agents2` on macOS and Linux. A default that is not writable fails with `POE2-RUNTIME-DIR-PERMISSION` and names `POB2_RUNTIME_DIR`.
- Engine: `POB2_ENGINE_DIR` (or `POB2_ROOT`), else `<runtime>/engine`, else a valid `POB2_LEGACY_DIR`. A valid engine has `PoE2/Launch.lua` and `Data/bridge/bridge.lua`, plus `bin/luajit`, `bin/lua-utf8.so` and `bin/runtime.stamp` on macOS and Linux.
- Cache: `POB2_CACHE_DIR`, else `<runtime>/cache`.
- Runtime state: `daemon_poe2.json`, `daemon_poe2.lock`, `daemon_poe2.log`, `daemon_poe2_boot_error.json`, `config.json` (the language `pob2 lang` saved), `update_state.json`, `changelog_seen.txt`, `pob2_user*/`, and `cache/` (`http/`, `cx/`, Trade2 metadata, `trade2_ratelimit_<realm>.json`).

## Assets and the SEA

- **Asset SSOT.** Runtime Lua and static data live only in `poe2/assets/{lua,data}/` (indexed by `poe2/assets/manifest.json`). `locatePoe2Assets()` (`lua-bridge/src/asset_locator.ts`) checks an explicit option, then `POB2_ASSETS_DIR`, then `<execDir>/assets/ssot` (or `../assets/ssot` for standalone SEA), then walks up the checkout to `poe2/assets`, and requires `headless_runner.lua`, `mechanics_facts.json`, and `modsview_weights.json.gz`. `POB2_DATA_DIR` stays strictly for the engine's `Data/` directory (there is no `POB2_LUA_DIR`). `bridge.lua` is not a repo asset: it comes from the bootstrapped engine (`Data/bridge/`). Never copy or symlink these files into `packages/`, `apps/`, or `tools/` (lightweight tool fixtures excepted).
- **SEA build** (`apps/cli/scripts/build-sea.mjs`, `pnpm -C poe2 --filter @pob4agents/pob2-cli run build:sea`). esbuild bundles the CLI and CPU worker to CommonJS for Node 22 with `koffi` external (`koffi.node` is copied beside the binary on Windows, and optionally on POSIX); the skill files listed in `apps/cli/sea-assets.json` and `poe2/assets/data/CHANGELOG.md` are embedded as SEA assets; all SSOT runtime files from `poe2/assets/{lua,data}`, Trade2 metadata, and workload fixtures are staged into `dist/sea/assets/ssot/` and checked against the required inventory; `poe2/LICENSE` and `poe2/ATTRIBUTION.md` ship beside the binary; on POSIX, `--posix-runtime <dir>` (or `POB2_BUNDLE_RUNTIME`) bundles pinned LuaJIT `2460b3f` + `lua-utf8 0.1.6` under `dist/sea/runtime/bin/`. postject injects the SEA blob (on macOS: `codesign --remove-signature` -> `NODE_SEA` inject -> ad-hoc `codesign --sign -`), unlinks intermediate `cli.cjs`, and probes `--version --json`.
- **`pob2 setup`** (`apps/cli/src/cli/setup.ts`) installs the skill from the SEA, then `<execDir>/assets/skill`, then the checkout's `skill/`, into `.claude/skills/pob2`, `.agents/skills/pob2` and `.dsh/skills/pob2` of the workspace (default), the home directory (`--global`, `--global-only`) or both (`--all`); a differing global file is kept as `.bak`.
- **Changelog notice.** The CLI announces a release once, after an upgrade, when its `CHANGELOG.md` section carries a `<!-- announce -->` line; the watermark is `<runtime>/changelog_seen.txt`. `--json`, `--quiet`, `POB2_NO_CHANGELOG_NOTICE=1`, the daemon commands and a failed command neither print it nor move the watermark.

## Environment variables

Only `POB2_*` names (and the standard proxy and OS variables); never `POB_*`.

| Variable | Purpose |
|---|---|
| `POB2_RUNTIME_DIR` | Runtime root (daemon state, engine, cache, config) |
| `POB2_ENGINE_DIR` / `POB2_ROOT` | Explicit engine root |
| `POB2_LEGACY_DIR` | Fallback engine, used only when valid |
| `POB2_DATA_DIR` | The engine's `Data/` directory; never the asset data |
| `POB2_CACHE_DIR` | HTTP, exchange-rate, metadata and rate-limit cache |
| `POB2_ASSETS_DIR` | Asset root holding `lua/` and `data/` |
| `POB2_META_FIXTURE_DIR` | Trade2 metadata directory (`{intl,tw,cn}_{leagues,items,stats}.json`) |
| `POB2_WAYSTONE_BRICKS_PATH` | `waystone_bricks.json` for `regex waystone` |
| `POB2_BUILDS_DIR` | PoB2 `Builds/` folder for `import --list-local` and local loads |
| `POB2_LUAJIT` / `POB2_LUA51_DLL` / `POB2_ENGINE_CMD` | Engine host overrides (POSIX LuaJIT, Windows DLL, custom command) |
| `POB2_DAEMON_HOST` / `POB2_DAEMON_PORT` / `POB2_DAEMON_IDLE_SEC` | Daemon bind address and idle shutdown |
| `POB2_SLOT` | Default daemon build slot when `--target` / `--slot` is omitted (fallback `main`) |
| `POB2_OFFLINE` | `1`, `true` or `yes`: no update checks or live market requests (same as `--offline`) |
| `POB2_PROXY`, then `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` | Proxy for every download and query (http, https, socks5) |
| `POB2_GITHUB_MIRROR` | Mirror prefix for GitHub downloads in `bootstrap` / `update` |
| `POB2_SOURCE` | Release channel: `github` (default) or `gitcode` |
| `POB2_LANG` | Display language `zh-CN` (default), `zh-TW` or `en`; overrides `config.json` |
| `POB2_NO_CHANGELOG_NOTICE` | No changelog notice after an upgrade |
| `POB2_POESESSID` / `POB2_POE_COOKIE` / `POB2_CN_POESESSID` / `POB2_CN_TRADE_BASE_URL` | Trade2 sessions and the loopback cn test URL; read only by `auth_guard.ts` and removed from the environment at once (see [guides/trade.md](guides/trade.md)) |
| `POB2_TEST_PERF_SLACK` | Timing multiplier for performance-sensitive CLI tests (default `1`) |
| `POB2_DEBUG` | Debug output from the bridge guards |

`POB2_OAUTH_CLIENT_ID` is reserved in `POB2_ENV_KEYS` and remains shelved while GGG's OAuth registration is paused.

## Chinese locales

The display language is `zh-CN` (default), `zh-TW` or `en`, from `POB2_LANG`, then `<runtime>/config.json` (written by `pob2 lang`). An engine child takes the language through its environment at start and gets `set_locale` after the handshake when it advertises `caps.localeSwitch`. `pob2 lang <lang>` saves `config.json` and best-effort sends the daemon's `lang` live-switch RPC to any already-running daemon so active slots switch immediately without restarting (and succeeds cleanly without starting a stopped daemon). Chinese text is folded to Simplified with `core`'s `foldHan` (generated from Unihan) on both sides of a match, and clipboard text loses the Tencent and TW local-mod prefixes (`该装备的`, `此物品的`, `此装备的`, `該裝備的`, `此裝備的`) before matching (`#34-B2`). Item, tablet and relic bases resolve per realm (`intl` `Tablet`, `tw` `碑牌`, `cn` `石板`; `#34-B6`).

## Hard constraints

### Engine RPCs

`lua-bridge/src/guards.ts` (`FORBIDDEN_RPC_METHODS`) refuses `tj_open`, `tj_close`, `tattoo_open`, `import_tree_url`, `export_tree_url`, `config_mod_search`, `config_mod_add`, `set_pob_options`, `oauth_logout`, `import_from_uri` and `save_build_as`. PoB2 settings are never changed, and the CLI writes files to disk itself. Shared XML is capped at 64 MiB.

### Numbers

DPS, EHP, resistances and Spirit of a build come from the engine (`get_stats`, `node_power`, `eval_isolated_node`, `trade_eval_items`, `compute_grad_build` and the audit probes). `craft` and `solvers` are pure math over inputs (probabilities, MDP, knapsack, exact cover, Steiner trees, regex set cover). An offline heuristic (`rune rank` / `instill rank --offline-heuristic`, the craft orchestrator's estimated gains, `trade recommend` without a daemon) must say so in its answer, never pass for an engine number. Mechanics that PoB2 does not model are listed in [unverified-mechanics.md](unverified-mechanics.md) and are never turned into facts.

### Agent guards (`#TG-TS1`..`#TG-TS6`)

Agent-safety tightenings locked in section 7 of `CONTRACT.md` and verified by `golden-parity`:

- `#TG-TS1`: `checkInlineInputGuard` rejects a bare argument over 4,096 code points (`POE2-INPUT-TOO-LARGE`) without echoing it; `--clipboard` never echoes clipboard text.
- `#TG-TS2`: `POE2-RUNTIME-DIR-PERMISSION`, the bootstrap precheck (`POE2-BOOTSTRAP-PRECHECK-FAILED`), and `redactSecrets` / `redactUrlCredentials`, which never call `new URL()` on untrusted text.
- `#TG-TS3`: a what-if that changes nothing (empty ops or variants, an edit to the current state, a duplicate equip or allocation, a `noOp` bridge result) exits `1` with `POE2-NO-OP`.
- `#TG-TS4`: human output of 48,000 or more code points becomes a preview with advice to narrow it; the third repeat over 8,000 for the same `(rev, command)` in one process is folded. `--json` is never changed and nothing spills to disk.
- `#TG-TS5`: the SEA bundles the skill and `pob2 setup` deploys it.
- `#TG-TS6`: a refusal of PoE1 input never names a `pob` command or a `POB_*` variable; it carries `details.otherProduct` and, in human output, `poe1Redirect()` in the display language (`apps/cli/test/cross_game_redirect.test.ts` scans the sources).

### PoE2 only

`core/guardrails/` refuses PoE1 input with exit `1` and `POE2-CROSS-GAME-BLOCK`: PoE1 build XML (`<PathOfBuilding>`), PoE1-only classes and traps, PoE1 bases (`checkPoe1BaseHallucination`), PoE1 URLs (`URL_GATE_RULES`), a PoE1 `daemon.json` and the PoE1 token header. Stale `0.1` bases (`Expert`, `Advanced`) warn with `POE2-STALE-BASE` instead of mapping silently (`#34-B3`). The game rules that differ from PoE1 are the red lines in [../AGENTS.md](../AGENTS.md).

### Network

- Build URLs (`importers/src/build_import/url_guard.ts`) must be https on a public host: at most 5 redirects; no `localhost`, `*.local`, private or obfuscated IP addresses (literal or resolved), and never `api.github.com`. WeGame share links are fetched without a login and capped at 4 MiB.
- Trade2 is read-only and locked to `securable`, with sessions only from the environment, per-realm host allowlists, GGG's rate-limit headers, and graceful degradation: see [guides/trade.md](guides/trade.md).

## Adding a command

1. **Put the logic in a package**, not in `apps/cli`: pure math in `craft` or `solvers`, engine work in `analyzer`, network and data in `importers`. Respect the DAG and the purity rules above; numbers about a build come from the engine.
2. **Reach the engine through the daemon.** Register an action in `daemon/handlers_analysis.ts` or `handlers_rebalance_rune.ts` that runs on the slot's `BridgeClient`, never with a forbidden RPC. A build edit runs inside a `BuildTransaction`, which rolls back unless committed; never restore a build by hand.
3. **Add the CLI** in the matching `apps/cli/src/cli/commands/<group>.ts`, with a `CliCommandDef` (name, summary, usage, subcommands) and a `parseSubFlags` spec, registered in `commands/index.ts`. Use `callDaemon`, `emitCommandOutput` and `AppError` codes from `schema`'s `ERROR_CODES` (add a code there, never a bare string).
4. **Keep the contracts**: the envelope, exit codes `1` / `5`, `POE2-NO-OP` for an edit that does nothing, `--fields` / `--section` on reads, the input guard on any build or item argument, `POB2_*` names only, and PoE1 input refused without naming a PoE1 command.
5. **Update the parity contract & snapshots.** Record CLI/JSON behaviour changes in `tools/golden-parity/CONTRACT.md` and refresh golden snapshots (`fixtures/oracle_snapshots.json`) as needed; any deliberate tightening gets a `#TG-TS*` row.
6. **Test** with `node --test` in the package, offline and on fake engines (`launchSpecOverride`).
7. **Document** every flag in [guides/commands.md](guides/commands.md) (and [guides/trade.md](guides/trade.md) for trade), and the recipe in `poe2/skill/` when agents should use it; a new skill file goes in `apps/cli/sea-assets.json`.

## Verification

From repo root (`python3 .github/scripts/check_layout.py`) and `poe2/` (`pnpm -C poe2 ...`):

- `python3 .github/scripts/check_layout.py`: repo layout, `poe2/assets/{lua,data}` presence, first-line SPDX (`GPL-3.0-only` vs `GPL-3.0-or-later`), byte-identical `LICENSE` copies, cross-game isolation, workflow ownership, and retired-oracle guard.
- `pnpm -C poe2 lint`: Biome (2 spaces, 100 columns, LF, sorted imports, `node:` imports, `noExplicitAny`).
- `pnpm -C poe2 arch-lint` (`tools/arch-lint`; prints `FAIL [<rule>] file:line -- message | Fix: ...` and `ARCH-LINT OK` / `FAILED`): `[dag]`, `[isomorphic]`, `[koffi-owner]`, `[type-safety]` (no `any`, no `@ts-ignore` / `@ts-expect-error`, no `as T` or `<T>` casts except `as const`), `[code-budget]` (source `<= 650` lines and `<= 24,000` bytes, tests `<= 1,000` lines and `<= 38,000` bytes, functions `<= 200` lines), `[asset-ssot]` (no symlinks, `.lua` files or copied data bundles; `poe2/assets/{lua,data}` SSOT; `skill/` and `sea-assets.json` in sync), `[skill-budget]` (`SKILL.md <= 6.5 KB`, `<= 160` lines, line `<= 220` chars), and `[no-local-paths]`.
- `pnpm -C poe2 typecheck`: `tsc -b` with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `NodeNext`.
- `pnpm -C poe2 test`: `tsc -b`, then `node --test` in every package. No TypeScript test needs a real engine.
- `pnpm -C poe2 data-pipeline`: fingerprints the `intl` / `tw` / `cn` Trade2 snapshots (default output target `poe2/assets/data`) and checks drift detection (`--expect-drift`, `--fail-on-drift`).
- `pnpm -C poe2 golden-parity`: runs fixture parity; `pnpm -C poe2 --filter @pob4agents/golden-parity run parity:all` runs all 49 contract & golden-snapshot suites + `#TG-TS1..6` 100% Python-free against `apps/cli` (or the SEA binary) with `POB2_OFFLINE=1` (optional `--record-oracle` exists only when explicitly recording snapshots against an external oracle).

## CI and releases

- `repo-layout.yml`: runs `check_layout.py --self-test` and `check_layout.py` on every push and PR.
- `ci-ts.yml`: covers `poe2/**`, `install-poe2.*`, `bucket/pob2.json`, `.github/workflows/{ci-ts,release-poe2}.yml`, and `.github/scripts/check_layout.py` — runs `lint`, `arch-lint`, `typecheck`, `test`, `data-pipeline`, Python-free `golden-parity`, installer self-tests, and SEA build smoke on Linux (Node 22 floor and 24) and Windows (Node 24).
- `release-poe2.yml` (`poe2-v*` tags): gates the TypeScript workspace and builds 5-platform pure Node SEA archives (`windows-x64.zip` and `{macos-arm64,macos-x64,linux-x64,linux-arm64}.tar.gz`, plus stable aliases) alongside 4 POSIX pinned LuaJIT `2460b3f` runtime tarballs (`apps/cli/scripts/build-posix-runtime.sh`, `apps/cli/scripts/release-tools.mjs`), signs `SHA256SUMS.txt` with Ed25519 (`SHA256SUMS.txt.sig`), publishes to GitHub Releases with `--latest=false` + a post-publish `/releases/latest` non-hijack guard, and updates `bucket/pob2.json` for Scoop (`mirror-gitcode.yml` mirrors `poe2-v*` releases to `https://gitcode.com/exilemoulei/pob4agents`). Zero Python runtime, zero PyPI `pob4agents2`.
