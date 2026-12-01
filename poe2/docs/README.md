# Documentation

Everything about the PoE2 TypeScript `pob2` (`packages/`, `apps/cli/`, `tools/`) beyond its README lives here. When a doc and the code disagree, the code wins.

## Architecture & contributor guides

- [architecture.md](architecture.md): how a command reaches the engine, the package layers, engine and runtime paths, environment variables, the hard constraints, the checklist for adding a command, verification and CI. Read it before changing TypeScript code.
- [ts-contributor-guide.md](ts-contributor-guide.md) (Chinese): local setup, the Phase 1 waves (W1A..W1E) and the Phase 2 cutover conditions.

## Guides

How to use a feature end to end.

| Doc | What it covers |
|---|---|
| [guides/commands.md](guides/commands.md) | Every `pob2` subcommand with its flags |
| [guides/trade.md](guides/trade.md) | Read-only Trade2 (`pob2 trade`, and the trade flags of `tablet`, `item` and `craft`): the `securable` lock, the three realms, auth tiers and degradation |

## Elsewhere in the repo

| File | Purpose |
|---|---|
| [../README.md](../README.md) / [../README_EN.md](../README_EN.md) | User docs: install, skill, first commands |
| [../AGENTS.md](../AGENTS.md) | PoE2 working rules: layout, gates, asset SSOT, TypeScript rules, mechanics red lines; `CLAUDE.md` imports it. Repo-wide rules are in [../../AGENTS.md](../../AGENTS.md) |
| [../tools/golden-parity/CONTRACT.md](../tools/golden-parity/CONTRACT.md) | The normative CLI and JSON contract: env vars, envelope, error codes, daemon, tablets, regex, the intentional tightenings (`#TG-TS1..6`) and regression contracts (`#34-B1..6`) |
| [../tools/golden-parity/WORKLOAD_SPEC.md](../tools/golden-parity/WORKLOAD_SPEC.md) | The S1..S4 workloads the parity suite runs |
| [../tools/arch-lint/README.md](../tools/arch-lint/README.md), [../tools/data-pipeline/README.md](../tools/data-pipeline/README.md), [../tools/golden-parity/README.md](../tools/golden-parity/README.md) | The three workspace tools |
| [../skill/SKILL.md](../skill/SKILL.md) | PoE2 agent skill (deployed by `pob2 setup`), with topic references in [../skill/references/](../skill/references/) |
| [../../CONTRIBUTING.md](../../CONTRIBUTING.md) | Where a new contributor starts |
| [../../SECURITY.md](../../SECURITY.md) | How to report a vulnerability |

## Adding a doc

- User guides go in `guides/`. Add a row to the table above.
- File names are lower-case kebab-case. Chinese docs end in `.zh-CN.md`.
