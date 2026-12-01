# pob4agents2 (`pob2`, Path of Exile 2)

[简体中文](README.md) | **English**

Headless Path of Building 2 for AI agents, for PoE2 `0.5.5+`: passwordless CN WeGame share-link import, `pob2 craft` crafting odds & MDP routes, amulet instillation & rune/soul-core Pareto ranking, resistance cap+overcap fixing & Spirit knapsack.

For Path of Exile 1, use `pob`: see the [repository home](../README_EN.md).

## Install

- **Windows**:
  ```powershell
  irm https://raw.githubusercontent.com/exilemoulei/pob4agents/main/install-poe2.ps1 | iex
  ```
- **macOS / Linux**:
  ```bash
  curl -fsSL https://raw.githubusercontent.com/exilemoulei/pob4agents/main/install-poe2.sh | bash
  ```

If GitHub needs a proxy, set `POB2_PROXY` (or `POB2_GITHUB_MIRROR`) before running the installer.

Until the first `poe2-v*` release is published, the installers have nothing to download; install from `main` with Python 3.11+ instead (`pipx install` takes the same URL):

```bash
uv tool install "git+https://github.com/exilemoulei/pob4agents.git@main#subdirectory=poe2/oracle"
```

Then, once:

```bash
pob2 bootstrap
pob2 status
```

`pob2 bootstrap` takes `--proxy http://127.0.0.1:<port>` and also honours `POB2_GITHUB_MIRROR`.

## Agent skill

Copy the whole [`skill`](skill) folder (`SKILL.md` and `references/`) into your agent's skills directory, then open a new chat:

| Client | Folder |
| :--- | :--- |
| Claude Code | `~/.claude/skills/pob2` |
| Codex / Antigravity / OpenCode / Generic | `~/.agents/skills/pob2` |
| DeepSeek Harness (DSH) | `~/.dsh/skills/pob2` |

## First commands

```bash
pob2 load <pobb.in / poe.ninja / WeGame link, or a file>
pob2 diagnose
pob2 summary
pob2 --help
```

Trade search reads your session from `POB2_POESESSID` (or `POB2_CN_POESESSID`). Keep it in an environment variable, never in a command argument.

## License

`GPL-3.0-only`, see [LICENSE](LICENSE); third-party sources are listed in [oracle/ATTRIBUTION.md](oracle/ATTRIBUTION.md). Code rules: [AGENTS.md](AGENTS.md).
