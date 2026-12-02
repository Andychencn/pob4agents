# PoE2 (`pob2`)

`pob2` is the Path of Exile 2 (`0.5.5+`) headless Path of Building CLI, daemon and crafting solver. It has two implementations while it migrates. `oracle/` (Python) is what ships today and is the frozen parity baseline for Phase 1. The TypeScript workspace rooted here (`packages/`, `apps/cli/`, `tools/`) replaces it at the Phase 2 cutover, as a single Node SEA binary. Repo-wide rules are in [../AGENTS.md](../AGENTS.md); [oracle/AGENTS.md](oracle/AGENTS.md) adds the oracle's. [docs/architecture.md](docs/architecture.md) describes the TypeScript CLI (read it before changing TS code), [docs/README.md](docs/README.md) indexes the PoE2 docs, and the full TS contributor guide (in Chinese) is [docs/ts-contributor-guide.md](docs/ts-contributor-guide.md).

## Layout

| Path | What |
| --- | --- |
| `assets/` | `lua/` and `data/`: the PoE2 runtime assets both tracks read, the one tracked copy |
| `oracle/` | Python `pob2_cli`; `setup.py` copies `assets/` into its wheel and sdist; `ATTRIBUTION.md` is the PoE2 attribution that every distribution ships |
| `README.md`, `README_EN.md` | User docs: install, skill, first commands, license; change them with the install flow or a command they name |
| `skill/` | The PoE2 agent skill (`SKILL.md`, `references/`), single source for every copy shipped |
| `packages/` | 8 `@pob4agents/*` libraries, L0 -> L2 (see TypeScript rules) |
| `apps/cli/` | `@pob4agents/pob2-cli`: CLI, daemon, worker pool, SEA build (`scripts/build-sea.mjs`, `sea-assets.json`) |
| `tools/arch-lint/` | The architecture gate (DAG, purity, type safety, budgets, asset SSOT, local paths, skill budget, env injection, folder cycles) |
| `tools/data-pipeline/` | Trade2 metadata snapshots for the three realms and the schema-drift check |
| `tools/golden-parity/` | Oracle vs TS black-box parity; the contract is `CONTRACT.md` |
| root of the repo | `install-poe2.{sh,ps1}`, `bucket/pob2.json`; workflows `ci-poe2.yml`, `ci-ts.yml`, `engine-poe2-*.yml`, `release-poe2.yml` |

## Commands (from `poe2/`; Node >= 26 LTS, latest 26.x recommended; pnpm pinned by `packageManager`)

```bash
pnpm install --frozen-lockfile
pnpm lint                     # Biome; `pnpm format` rewrites
pnpm arch-lint                # architecture gate
pnpm typecheck                # tsc -b over the workspace
pnpm test                     # tsc -b, then node --test in every package
pnpm data-pipeline            # Trade2 drift check (offline)
pnpm golden-parity            # parity fixtures; `pnpm --filter @pob4agents/golden-parity run parity:all` adds the live oracle suites
pnpm --filter @pob4agents/craft test                   # one package
pnpm --filter @pob4agents/pob2-cli run build:sea       # single-file binary in apps/cli/dist/sea/
```

The oracle's gate is in [oracle/AGENTS.md](oracle/AGENTS.md). A change to `assets/` or to behaviour covered by `CONTRACT.md` runs both tracks' gates and `parity:all`.

## Shared rules (both tracks)

- **Asset SSOT.** Runtime Lua and static data exist only under `assets/{lua,data}/`. The oracle finds them through `bundled_asset_path()` (`game_profile.py`), and its wheel, sdist and PyInstaller bundle carry them as `pob2_cli/{lua,data}`. TS finds them through `locatePoe2Assets()` (`POB2_ASSETS_DIR` or checkout discovery), and the SEA bundles them. Never copy or symlink `.lua` files, data bundles or `SKILL.md` into `packages/`, `apps/` or `tools/` (test fixtures excepted).
- **Namespace.** Never import `pob_cli` or read `POB_*`. Use `POB2_*` env vars (`POB2_RUNTIME_DIR`, `POB2_ENGINE_DIR`, `POB2_DATA_DIR`, `POB2_ASSETS_DIR`, `POB2_LANG`, `POB2_SLOT`, `POB2_OFFLINE`, `POB2_PROXY`, `POB2_GITHUB_MIRROR`, `POB2_SOURCE`), `X-PoB2-Token`, the `pob4agents2` app dir, and `"game": "poe2"` in JSON.
- **Parity.** A behaviour change on either side updates `tools/golden-parity/CONTRACT.md`. Where TS deliberately tightens the oracle's behaviour, the contract records it (section 7); the oracle is not changed to match.
- **Skill.** `skill/` is the only copy. The SEA bundles the files listed in `apps/cli/sea-assets.json`, and the TS CLI's `pob2 setup` installs them into `.claude/skills/pob2`, `.agents/skills/pob2` and `.dsh/skills/pob2` (workspace, home, or both with `--all`); arch-lint fails a stale or incomplete list.
- **Releases.** A `poe2-v*` tag that matches the oracle's `__version__` runs `release-poe2.yml`: signed assets, published with `--latest=false` so `/releases/latest` stays PoE1 (the job fails if it does not), notes listing only commits under `poe2/` and its installers since the previous `poe2-v*` tag, then `bucket/pob2.json` and PyPI `pob4agents2`. Tag only when a release is asked for.

## PoE2 `0.5.5+` mechanics red lines

- **8 non-contiguous class IDs**: `1` Witch, `2` Ranger, `6` Warrior, `7` Sorceress, `8` Huntress, `9` Mercenary, `10` Monk, `11` Druid.
- **Dual weapon sets**: node-level `allocMode (0|1|2)`, per-skill `set1`/`set2` (`weaponSetEnvs`), and `+5 Str/Dex/Int` attribute overrides must snapshot and roll back idempotently.
- **Rules that differ from PoE1**: Spirit pool (`Spirit - SpiritUnreserved`); 50% base block cap; Deflection; Armour applies before elemental resistance; two-step final-only conversion; Quality = 1% MORE; Chaos deals 2x to ES, and Bleed/Poison bypass ES; no 0.033 s CoC tick breakpoints (Meta Energy replaces them); no `tj_open`/`tattoo_open`.
- **Supports and crafting**: normal supports stack across skills; only `isLineage` and global reservation supports are limited to 1 copy (same-skill exclusion by `gemFamily`). Max 1 `Crafted` mod per item (fractured still occupies a slot; `Desecrated` max 1 independently). Scouring, Alteration, Homogenising Omens and the Recombinator are removed.
- **Engine shields**: guard `#2529` (`mainOutput == nil` crash) and `#2582` (missing `0.5.5` base silently drops the weapon).

## TypeScript rules

- **Package DAG**: no cycles, and only the edges in `PACKAGE_DAG_ALLOWLIST` (`tools/arch-lint/src/types.ts`, the authoritative list; some are within a layer, such as `analyzer -> importers`). Imports go through `@pob4agents/*` dependencies, never relative paths into another package.
  - L0 `schema` (external: `zod` only), `core`; L1 `craft`, `solvers`, `lua-bridge`, `updater`; L2 `importers`, `analyzer`; L3+L4 `apps/cli`. `tools/*` depend on no workspace package, and nothing depends on them.
  - `schema`, `core`, `craft`, `solvers` are pure isomorphic: their `src/` uses no `node:*`, Node built-ins, `koffi`, clipboard packages, `process`, `Buffer`, `__dirname` or `__filename`.
  - Only `lua-bridge` may depend on or import `koffi`.
- **No `any`, in any form, anywhere** (`src/`, tests, tools). Not written (`any`, `any[]`, `Record<string, any>`, `Promise<any>`), not implicit, and not inherited from APIs that return it (`JSON.parse`, `Response.json()`, untyped packages): put those results straight into `unknown` and narrow them. Biome `noExplicitAny` and the arch-lint `type-safety` rule fail the written forms; the rest is on the author.
- **Type safety**: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; no `@ts-ignore` / `@ts-expect-error` / `@ts-nocheck`, no `as Type` or `<Type>expr` assertions (`as const` only). Narrow external data with Zod or type guards.
- **Modules**: ESM with `NodeNext` resolution; relative imports end in `.js`; Node built-ins use the `node:` prefix.
- **Dependencies**: versions come from the `catalog:` in `pnpm-workspace.yaml`; change them only through pnpm.

## Commits

Scopes: `poe2` (oracle or skill), `poe2-ts` (workspace-wide), or the package name (`pob2-cli`, `lua-bridge`, `golden-parity` ...). Combine them as `poe2,pob2-cli`.
