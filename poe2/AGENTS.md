# PoE2 (`pob2`)

`pob2` is the Path of Exile 2 (`0.5.5+`) headless Path of Building CLI, daemon, and crafting solver. It is a pure TypeScript pnpm workspace (`@pob4agents/*`, 8-package DAG + `apps/cli` + `tools/*`) shipped as a 5-platform standalone Node SEA binary (`pob4agents2`, plus Scoop and the official GitCode mirror `https://gitcode.com/exilemoulei/pob4agents`). The legacy Python oracle and PyPI `pob4agents2` distribution are retired and barred by `.github/scripts/check_layout.py`.

Repo-wide rules live in [../AGENTS.md](../AGENTS.md). Read [docs/architecture.md](docs/architecture.md) before changing TypeScript code; [docs/README.md](docs/README.md) indexes all PoE2 docs, and [docs/ts-contributor-guide.md](docs/ts-contributor-guide.md) is the Chinese contributor guide.

## Layout

| Path | What |
| --- | --- |
| `assets/` | PoE2 asset SSOT: `lua/` (15 Lua bridge scripts), `data/` (static data + `CHANGELOG.md`), and `manifest.json` |
| `LICENSE`, `ATTRIBUTION.md`, `CHANGELOG.md` | `GPL-3.0-only` license (byte-identical to root `LICENSE`), GPLv3 §7(b) notices, and release changelog shipped with the SEA bundle |
| `README.md`, `README_EN.md`, `docs/` | User docs, architecture, contributor guide, command/trade guides, and `docs/unverified-mechanics.md` |
| `skill/` | PoE2 agent skill (`SKILL.md`, `references/`), single source bundled into the SEA and deployed by `pob2 setup` |
| `packages/` | 8 `@pob4agents/*` libraries, L0 -> L2 (see TypeScript rules) |
| `apps/cli/` | `@pob4agents/pob2-cli`: CLI, daemon, CPU worker pool, SEA & release scripts (`scripts/build-sea.mjs`, `scripts/build-posix-runtime.sh`, `scripts/release-tools.mjs`, `sea-assets.json`) |
| `tools/arch-lint/` | Architecture gate (DAG, purity, koffi ownership, type safety, code budgets, asset SSOT, skill budget, no local paths) |
| `tools/data-pipeline/` | Trade2 tri-realm metadata snapshots (`poe2/assets/data` target) and schema-drift check |
| `tools/golden-parity/` | Python-free black-box contract & golden-snapshot parity (`CONTRACT.md`, 49 suites + `#TG-TS1..6`, optional `--record-oracle`) |
| repo root | `install-poe2.{sh,ps1}`, `bucket/pob2.json`; workflows `ci-ts.yml`, `release-poe2.yml` (plus shared `repo-layout.yml`, `mirror-gitcode.yml`, `codeql.yml`) |

## Commands (from repo root or `poe2/`, Node >= 22.14, pnpm pinned by `packageManager`)

```bash
python3 .github/scripts/check_layout.py             # repo layout, SPDX, LICENSE & retired-oracle gate (from repo root)
pnpm -C poe2 install --frozen-lockfile
pnpm -C poe2 lint                                   # Biome (`pnpm -C poe2 format` rewrites)
pnpm -C poe2 arch-lint                              # architecture & skill-budget gate
pnpm -C poe2 typecheck                              # tsc -b over the workspace
pnpm -C poe2 test                                   # tsc -b, then node --test in every package
pnpm -C poe2 data-pipeline                          # Trade2 drift check (offline)
pnpm -C poe2 golden-parity                          # fixture & golden-snapshot parity (`parity:all` runs all 49 suites + #TG-TS1..6 Python-free)
pnpm -C poe2 --filter @pob4agents/craft test        # one package
pnpm -C poe2 --filter @pob4agents/pob2-cli run build:sea  # standalone SEA bundle in apps/cli/dist/sea/
```

A change to `poe2/assets/{lua,data}/` or behaviour covered by `CONTRACT.md` must pass `lint`, `arch-lint`, `typecheck`, `test`, `data-pipeline`, `parity:all`, and `check_layout.py`.

## Workspace rules

- **Asset SSOT.** Runtime Lua and static data exist only under `poe2/assets/{lua,data}/` (indexed by `poe2/assets/manifest.json`). Code resolves them exclusively through `locatePoe2Assets()` (`options` -> `POB2_ASSETS_DIR` -> `<dirname(execPath)>/assets/ssot` in standalone SEA -> checkout `poe2/assets`). `POB2_DATA_DIR` remains engine `Data/` only (no `POB2_LUA_DIR`). Never copy or symlink `.lua` files, static data bundles, or `SKILL.md` into `packages/`, `apps/`, or `tools/` (lightweight tool fixtures excepted).
- **Namespace.** Never import `pob_cli` or read `POB_*`. Use `POB2_*` env vars (`POB2_RUNTIME_DIR`, `POB2_ENGINE_DIR`, `POB2_DATA_DIR`, `POB2_ASSETS_DIR`, `POB2_LANG`, `POB2_SLOT`, `POB2_OFFLINE`, `POB2_PROXY`, `POB2_GITHUB_MIRROR`, `POB2_SOURCE`), `X-PoB2-Token`, the `pob4agents2` app dir, and `"game": "poe2"` in JSON.
- **Parity.** Any CLI/JSON behaviour change updates `tools/golden-parity/CONTRACT.md` and golden snapshots (`fixtures/oracle_snapshots.json`), and keeps all 49 suites + `#TG-TS1..6` green with zero skips and zero Python dependency.
- **Skill.** `skill/` is the only copy (`SKILL.md` `<= 6.5 KB`, `<= 160` lines, line `<= 220` chars). `build-sea.mjs` bundles the files in `apps/cli/sea-assets.json`, and `pob2 setup` installs them into `.claude/skills/pob2`, `.agents/skills/pob2`, and `.dsh/skills/pob2` (workspace, home with `--global`, or both with `--all`); `arch-lint` fails a stale or incomplete manifest.
- **Releases.** A `poe2-v*` tag matching `apps/cli/package.json` (`version`), `CLI_VERSION`, and `PACKAGE_VERSION` triggers `release-poe2.yml`: pure 5-platform Node SEA archives (`windows-x64.zip`, `{macos-arm64,macos-x64,linux-x64,linux-arm64}.tar.gz` + stable aliases) + 4 POSIX pinned LuaJIT `2460b3f` runtime tarballs + Ed25519-signed `SHA256SUMS.txt` / `.sig`, published with `--latest=false` + `/releases/latest` non-hijack guard, updating `bucket/pob2.json` and mirrored to GitCode (`https://gitcode.com/exilemoulei/pob4agents`). Zero Python, zero PyPI `pob4agents2`. Tag only when a release is asked for.

## PoE2 `0.5.5+` mechanics red lines

- **8 non-contiguous class IDs**: `1` Witch, `2` Ranger, `6` Warrior, `7` Sorceress, `8` Huntress, `9` Mercenary, `10` Monk, `11` Druid.
- **Dual weapon sets**: node-level `allocMode (0|1|2)`, per-skill `set1`/`set2` (`weaponSetEnvs`), and `+5 Str/Dex/Int` attribute overrides must snapshot and roll back idempotently.
- **Rules that differ from PoE1**: Spirit pool (`Spirit - SpiritUnreserved`); 50% base block cap; Deflection; Armour applies before elemental resistance; two-step final-only conversion; Quality = 1% MORE; Chaos deals 2x to ES, and Bleed/Poison bypass ES; no 0.033 s CoC tick breakpoints (Meta Energy replaces them); no `tj_open`/`tattoo_open`.
- **Supports and crafting**: normal supports stack across skills; only `isLineage` and global reservation supports are limited to 1 copy (same-skill exclusion by `gemFamily`). Max 1 `Crafted` mod per item (fractured still occupies a slot; `Desecrated` max 1 independently). Scouring, Alteration, Homogenising Omens, and the Recombinator are removed.
- **Engine shields**: guard `#2529` (`mainOutput == nil` crash) and `#2582` (missing `0.5.5` base silently drops the weapon).

## TypeScript rules

- **Package DAG**: no cycles, and only the edges in `PACKAGE_DAG_ALLOWLIST` (`tools/arch-lint/src/types.ts`, the authoritative list; some are within a layer, such as `solvers -> craft`). Imports go through `@pob4agents/*` dependencies, never relative paths into another package.
  - L0 `schema` (external: `zod` only), `core`; L1 `craft`, `solvers`, `lua-bridge`, `updater`; L2 `importers`, `analyzer`; L3+L4 `apps/cli`. `tools/*` depend on no workspace package, and nothing depends on them.
  - `schema`, `core`, `craft`, `solvers` are pure isomorphic: their `src/` uses no `node:*`, Node built-ins, `koffi`, clipboard packages, `process`, `Buffer`, `__dirname`, or `__filename`.
  - Only `lua-bridge` may depend on or import `koffi`.
- **No `any`, in any form, anywhere** (`src/`, tests, tools). Not written (`any`, `any[]`, `Record<string, any>`, `Promise<any>`), not implicit, and not inherited from APIs that return it (`JSON.parse`, `Response.json()`, untyped packages): put those results straight into `unknown` and narrow them. Biome `noExplicitAny` and the arch-lint `type-safety` rule fail the written forms; the rest is on the author.
- **Type safety**: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; no `@ts-ignore` / `@ts-expect-error`, no `as Type` or `<Type>expr` assertions (`as const` only). Narrow external data with Zod or type guards.
- **Modules**: ESM with `NodeNext` resolution; relative imports end in `.js`; Node built-ins use the `node:` prefix.
- **Dependencies**: versions come from the `catalog:` in `pnpm-workspace.yaml`; change them only through pnpm.

## Commits

Scopes: `poe2` (assets, docs, or skill), `poe2-ts` (workspace-wide), or the package name (`pob2-cli`, `lua-bridge`, `golden-parity` ...). Combine them as `poe2,pob2-cli`.
