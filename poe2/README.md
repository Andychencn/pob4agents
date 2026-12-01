# pob4agents2（`pob2`，流放之路 2）

**简体中文** | [English](README_EN.md)

专为 AI agent 打造的无头 Path of Building 2，支持 PoE2 `0.5.5+`：国服 WeGame 免密分享链接导入、`pob2 craft` 做装概率与 MDP 路线、涂灌/符文灵魂核心帕累托榜、抗性补满留余量与精魂背包。

流放之路 1 请用 `pob`，见[仓库首页](../README.md)。

## 安装

- **Windows**：
  ```powershell
  irm https://raw.githubusercontent.com/exilemoulei/pob4agents/main/install-poe2.ps1 | iex
  ```
- **macOS / Linux**：
  ```bash
  curl -fsSL https://raw.githubusercontent.com/exilemoulei/pob4agents/main/install-poe2.sh | bash
  ```

访问 GitHub 需要代理时，运行安装脚本前先设置 `POB2_PROXY`（或 `POB2_GITHUB_MIRROR`）。

首个 `poe2-v*` 版本发布之前，安装脚本没有可下载的版本，请改用 Python 3.11+ 从 `main` 安装（`pipx install` 用同一个地址）：

```bash
uv tool install "git+https://github.com/exilemoulei/pob4agents.git@main#subdirectory=poe2/oracle"
```

装好后运行一次：

```bash
pob2 bootstrap
pob2 status
```

`pob2 bootstrap` 可加 `--proxy http://127.0.0.1:<端口>`，同样会读取 `POB2_GITHUB_MIRROR`。

## Agent Skill

把整个 [`skill`](skill) 目录（`SKILL.md` 及 `references/`）复制到你的 agent 技能目录，然后新开一个对话：

| 客户端 | 目录 |
| :--- | :--- |
| Claude Code | `~/.claude/skills/pob2` |
| Codex / Antigravity / OpenCode / 通用 | `~/.agents/skills/pob2` |
| DeepSeek Harness (DSH) | `~/.dsh/skills/pob2` |

## 常用命令

```bash
pob2 load <pobb.in / poe.ninja / WeGame 链接，或文件>
pob2 diagnose
pob2 summary
pob2 --help
```

市集搜索从 `POB2_POESESSID`（或 `POB2_CN_POESESSID`）读取会话，只放在环境变量里，绝不写进命令参数。

## 开源协议

`GPL-3.0-only`，详见 [LICENSE](LICENSE)，第三方来源见 [oracle/ATTRIBUTION.md](oracle/ATTRIBUTION.md)。代码规则见 [AGENTS.md](AGENTS.md)。
