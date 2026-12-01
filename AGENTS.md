# pob4agents — Polyglot Monorepo Router

This repository is organised by game: everything for Path of Exile 1 lives in `poe1/`, everything for Path of Exile 2 in `poe2/`. The root keeps only repo plumbing plus the installers and `bucket/`, which installed clients fetch from fixed URLs. Three isolated tracks:

| Track | Game | CLI / Scope | Directory | License | Developer Guide |
| --- | --- | --- | --- | --- | --- |
| PoE1 (Python) | Path of Exile 1 (`3.30`) | `pob` | `poe1/cli/` | `GPL-3.0-or-later` | [poe1/cli/AGENTS.md](poe1/cli/AGENTS.md) |
| PoE2 Python Oracle | Path of Exile 2 (`0.5.5+`) | `pob2` | `poe2/oracle/` | `GPL-3.0-only` | [poe2/oracle/AGENTS.md](poe2/oracle/AGENTS.md) |
| PoE2 TypeScript (`p4a2dev`) | Path of Exile 2 (`0.5.5+`) | `pob2` (`@pob4agents/*`) | `poe2/packages/`, `poe2/apps/cli/`, `poe2/tools/` | `GPL-3.0-only` | [poe2/docs/ts-contributor-guide.md](poe2/docs/ts-contributor-guide.md) |

> **Analyzing a build as a user?** Use `pob` via [poe1/skill/SKILL.md](poe1/skill/SKILL.md) (PoE1) or `pob2` via [poe2/skill/SKILL.md](poe2/skill/SKILL.md) (PoE2) — no need to inspect source.

## Hard Boundaries (Isolation, License & Asset SSOT)

- **Zero cross-game coupling:** `poe1/cli/` (PoE1) and the PoE2 tracks (`poe2/oracle/`, `poe2/packages/`, `poe2/apps/cli/`, `poe2/tools/`) MUST NEVER import each other or share runtime/env namespaces (`POB_*` vs `POB2_*`).
- **One-way license boundary:** NEVER copy `GPL-3.0-only` PoE2 code (`poe2/oracle/`, `poe2/packages/`, `poe2/apps/`, `poe2/tools/`) back into `poe1/cli/` (`GPL-3.0-or-later`).
- **Single-runtime user bundles:** End-user distributions never mix Python and Node.js runtimes; `poe2/oracle/` serves as the development/CI parity oracle until Phase 2 cutover.
- **PoE2 Asset SSOT (Phase 0/1):** `poe2/oracle/src/pob2_cli/{lua,data}/` is the single physical source of truth for PoE2 runtime Lua and static data (located via `POB2_ASSETS_DIR` or checkout discovery in `@pob4agents/lua-bridge`). NEVER add symlinks or duplicate `.lua` / PoE2 static data bundles under `poe2/packages/`, `poe2/apps/`, or `poe2/tools/`.
- **TS DAG & runtime purity:** `poe2/packages/{schema,core,craft,solvers}` are Pure Isomorphic (`0 node:*`, `0 koffi` in `src/`); ONLY `poe2/packages/lua-bridge` may depend on or import `koffi`. All layer rules are enforced by `poe2/tools/arch-lint`.
- **Read the track-specific guide before editing code** in any track.

## Quick Gate Commands

```bash
# PoE1 Python track (poe1/cli)
python poe1/cli/scripts/check.py --fast     # ruff + AST arch lint (<3 s)
python poe1/cli/scripts/check.py            # fast gate + isolated pytest

# PoE2 Python Oracle track (poe2/oracle)
python poe2/oracle/scripts/check.py --fast    # ruff + AST arch/isolation/leak lint (<3 s)
python poe2/oracle/scripts/check.py --typecheck
python poe2/oracle/scripts/check.py           # fast gate + isolated offline pytest

# PoE2 TypeScript workspace, run from poe2/ (Node >=22.14, pnpm@12.16.1)
cd poe2
pnpm install --frozen-lockfile
pnpm lint                                         # Biome lint & format check
pnpm arch-lint                                    # TS Compiler API DAG, purity, budget & SSOT gate
pnpm typecheck                                    # tsc -b composite build & strict typecheck
pnpm test                                         # tsc -b && pnpm -r --if-present test (node --test)
pnpm data-pipeline                                # Trade2 offline metadata schema-drift check
pnpm golden-parity                                # Python Oracle vs TS CLI contract parity
```

## Quality Budgets, Ratchets & Repo Hygiene

- **Code budgets (no ignore pragmas):** Source files `<= 650` lines and `<= 24,000` bytes (CRLF); test files `<= 1,000` lines and `<= 38,000` bytes; functions/methods `<= 200` lines.
- **TS type-safety gate:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`; `0` explicit `any`, `0` `@ts-ignore`/`@ts-expect-error`, `0` unsafe `as <Type>` assertions (`as const` only).
- **CI ratchets:** Regular feature PRs and bugfixes must **not** edit `.github/workflows/engine.yml` ratchets; ratchets are raised once before a release to avoid cross-PR merge collisions.
- **Repo hygiene:** Never commit hardcoded local machine paths (drive-letter or user home paths), scratch working notes (`*_SPEC.md`, `*_PLAN.md`), engine binaries, or cookies/tokens.
