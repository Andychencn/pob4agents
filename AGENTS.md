# pob4agents

Headless Path of Building CLIs for AI agents, one product per game. Each game is self-contained: a user installs one without the other.

| Directory | Product | Stack | License |
| --- | --- | --- | --- |
| `poe1/` | `pob`, Path of Exile 1 (`3.30`): CLI, agent skill, docs, examples (PyPI `pob4agents` + standalone + Scoop) | Python 3.11+ | `GPL-3.0-or-later` |
| `poe2/` | `pob2`, Path of Exile 2 (`0.5.5+`): pure TypeScript `@pob4agents/*` 8-package DAG, 5-platform standalone Node SEA + Scoop + GitCode mirror, SSOT `assets/{lua,data}`, agent skill | TypeScript (Node >= 22.14, pnpm) | `GPL-3.0-only` |
| root | `.github/`, `install.{sh,ps1}`, `install-poe2.{sh,ps1}`, `bucket/` | | |

Each game's `AGENTS.md` holds its own rules. Read the one for the code you touch; this file holds only what is repo-wide.

> **Installing or using a product?** Start at [poe1/README_EN.md](poe1/README_EN.md) or [poe2/README_EN.md](poe2/README_EN.md).
>
> **Analyzing a build as a user?** Use `pob` via [poe1/cli/src/pob_cli/skill/SKILL.md](poe1/cli/src/pob_cli/skill/SKILL.md) or `pob2` via [poe2/skill/SKILL.md](poe2/skill/SKILL.md); no need to read source.

## Gates

```bash
python3 .github/scripts/check_layout.py                                             # layout: products separate, SPDX, LICENSE, no retired oracle
python poe1/cli/scripts/check.py --fast                                             # PoE1 fast gate (`check.py` for full)
pnpm -C poe2 lint && pnpm -C poe2 arch-lint && pnpm -C poe2 typecheck && pnpm -C poe2 test  # PoE2 TypeScript
```

Each game's `AGENTS.md` lists the rest (self-tests, data-pipeline, golden-parity, SEA builds) and what to run for a change. Report pass and skip counts.

## Cross-game rules

- **Zero coupling.** Nothing under `poe1/` imports, reads or runs anything under `poe2/`, or the reverse (the layout gate scans code, config, installers and workflows; each product's lint bans the other's package). Namespaces stay apart: `POB_*` vs `POB2_*` env vars, `pob4agents` vs `pob4agents2` runtime dirs, `v*` vs `poe2-v*` release tags.
- **One-way license boundary.** Never copy `GPL-3.0-only` code from `poe2/` into `poe1/` (`GPL-3.0-or-later`). Every code file starts on line 1 (or line 2 after a shebang) with its product's `SPDX-License-Identifier`, and every `LICENSE` copy (`poe1/cli/`, `poe2/`, kept inside each distributable project so its wheel or SEA bundle ships it) matches the root `LICENSE` byte for byte; the layout gate enforces both.
- **Single-runtime user bundles.** A distribution never mixes Python and Node.js runtimes. `poe1` ships Python (`pob4agents` on PyPI + standalone + Scoop); `poe2` ships 5-platform standalone Node SEA binaries (`pob4agents2` + Scoop + GitCode mirror `https://gitcode.com/exilemoulei/pob4agents`; the retired Python oracle and PyPI `pob4agents2` distribution are discontinued and barred by the layout gate).
- **The root stays plumbing.** Product code, docs and skills live in their game's directory. The installers and `bucket/` stay at the root because installed clients fetch them from fixed `main` URLs; never move or rename them. A new root entry, required product file or workflow is registered in `.github/scripts/check_layout.py`.

## Repo-wide conventions

- **Code budgets (no ignore pragmas):** source files `<= 650` lines and `<= 24,000` bytes (counted with CRLF), functions `<= 200` lines. PoE2 also holds test files to `<= 1,000` lines and `<= 38,000` bytes. Split before the limit rather than raising it.
- **Hygiene:** never commit local machine paths (drive letters, user homes), scratch notes (`*_SPEC.md`, `*_PLAN.md`, `PROGRESS.md`), engine binaries, real player share codes, or cookies and tokens.
- **Generated files** (lockfiles, `bucket/*.json`, generated tables and data) change only through their generator or package manager.
- **Docs move with the code** in the same change. When a doc and the code disagree, the code wins.
- **Supply chain:** every `uses:` in a workflow is pinned to a commit SHA with a `# vX.Y.Z` comment; release downloads are trusted only through the Ed25519-signed `SHA256SUMS.txt`.
- **Commits:** Conventional Commits, `type(scope): description`, one concern each. Scopes are listed in each game's `AGENTS.md`; changes spanning the repo use `repo` or `ci`.
- **Agent files:** `AGENTS.md` is the instruction file at every level; the `CLAUDE.md` beside it only imports it (`@AGENTS.md`).
