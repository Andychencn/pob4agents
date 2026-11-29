# Contributing

Thanks for helping with `pob4agents`. Rules live in track-specific guides so they stay in sync with the code:

- [AGENTS.md](AGENTS.md) — top-level polyglot monorepo router: tracks, license boundaries, asset SSOT, and quick verification gates.
- [docs/architecture.md](docs/architecture.md) & [python/pob_cli/AGENTS.md](python/pob_cli/AGENTS.md) — PoE1 Python CLI (`python/pob_cli/`, command `pob`). Read before changing PoE1 code; follow "Adding a command" for new subcommands.
- [python/pob2_cli/AGENTS.md](python/pob2_cli/AGENTS.md) — PoE2 Python Oracle (`python/pob2_cli/`, command `pob2`).
- [docs/poe2-ts-contributor-guide.md](docs/poe2-ts-contributor-guide.md) — PoE2 TypeScript monorepo (`packages/`, `apps/pob2-cli/`, `tools/` on `p4a2dev`): 8-package DAG, `pnpm` workflows, arch-lint gates, and Phase 1 Wave 1A–1E tasks.

## Quick Local Checks

```bash
# PoE1 Python (python/pob_cli)
uv sync --project python/pob_cli --extra dev
python python/pob_cli/scripts/check.py --fast
POB_OFFLINE=1 uv run --project python/pob_cli pytest -q

# PoE2 Python Oracle (python/pob2_cli)
uv sync --project python/pob2_cli --extra dev
python python/pob2_cli/scripts/check.py --fast
python python/pob2_cli/scripts/check.py --typecheck
POB2_OFFLINE=1 uv run --project python/pob2_cli pytest -q

# PoE2 TypeScript workspace (Node >=22.14, pnpm@12.16.1)
pnpm install --frozen-lockfile
pnpm lint
pnpm arch-lint
pnpm typecheck
pnpm test
```

## Pull Requests & Security

- Fill in every section of the [pull request template](.github/pull_request_template.md), including the AI disclosure.
- Report security issues via [SECURITY.md](SECURITY.md), never in a public issue.
- **Isolation & license boundaries:** `python/pob_cli/` (`GPL-3.0-or-later`) supports Path of Exile 1 only — changes that weaken its PoE2 guardrails will not be merged, and `GPL-3.0-only` code from PoE2 tracks (`python/pob2_cli/`, `packages/`, `apps/`, `tools/`) must never be copied back into `python/pob_cli/`.
