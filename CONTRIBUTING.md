# Contributing

Thanks for helping with `pob4agents`. Rules live in track-specific guides so they stay in sync with the code:

- [AGENTS.md](AGENTS.md) — repo router: the two games, cross-game and license boundaries, repo-wide conventions and gates.
- [poe1/docs/architecture.md](poe1/docs/architecture.md) & [poe1/AGENTS.md](poe1/AGENTS.md) — PoE1 Python CLI (`poe1/cli/`, command `pob`). Read before changing PoE1 code; follow "Adding a command" for new subcommands.
- [poe2/docs/architecture.md](poe2/docs/architecture.md) & [poe2/AGENTS.md](poe2/AGENTS.md) — PoE2 (`poe2/`, command `pob2`): the TypeScript CLI's architecture, shared rules, the workspace and its gates; [poe2/oracle/AGENTS.md](poe2/oracle/AGENTS.md) adds the Python oracle's. Read before changing PoE2 code; follow "Adding a command" for new subcommands.
- [poe2/docs/ts-contributor-guide.md](poe2/docs/ts-contributor-guide.md) — PoE2 TypeScript monorepo (`poe2/packages/`, `poe2/apps/cli/`, `poe2/tools/` on `p4a2dev`): 8-package DAG, `pnpm` workflows, arch-lint gates, and Phase 1 Wave 1A–1E tasks.

## Quick Local Checks

```bash
# PoE1 Python (poe1/cli)
uv sync --project poe1/cli --extra dev
python poe1/cli/scripts/check.py --fast
POB_OFFLINE=1 uv run --project poe1/cli pytest -q

# PoE2 Python Oracle (poe2/oracle)
uv sync --project poe2/oracle --extra dev
python poe2/oracle/scripts/check.py --fast
python poe2/oracle/scripts/check.py --typecheck
POB2_OFFLINE=1 uv run --project poe2/oracle pytest -q

# PoE2 TypeScript workspace, run from poe2/ (Node >=26 LTS, latest 26.x recommended, pnpm@12.16.1)
cd poe2
pnpm install --frozen-lockfile
pnpm lint
pnpm arch-lint
pnpm typecheck
pnpm test
pnpm data-pipeline
pnpm golden-parity
```

## Pull Requests & Security

- Fill in every section of the [pull request template](.github/pull_request_template.md), including the AI disclosure.
- Report security issues via [SECURITY.md](SECURITY.md), never in a public issue.
- **Isolation & license boundaries:** `poe1/cli/` (`GPL-3.0-or-later`) supports Path of Exile 1 only — changes that weaken its PoE2 guardrails will not be merged, and `GPL-3.0-only` code from PoE2 tracks (`poe2/oracle/`, `poe2/packages/`, `poe2/apps/`, `poe2/tools/`) must never be copied back into `poe1/cli/`.
