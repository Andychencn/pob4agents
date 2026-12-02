# PoE2 Build I/O, Audit, CoW What-If, Solvers & Lifecycle Reference

## 1. Input Hygiene & Build I/O
- **Long Share Codes / XML**: NEVER copy or rewrite a pasted long share code into a file or pass `> 4,096` characters inline on the command line. Use:
  - `pob2 load --clipboard` (direct clipboard ingestion, zero raw text echo)
  - `pob2 load @build.xml` (existing local file reference)
  - `pob2 import -` (read from stdin)
- **Supported Sources for `load` / `import`**: `pobb.in`, `poe2db.tw`, `poe.ninja/poe2`, `maxroll`, passwordless CN WeGame share link, local XML (`@file`), or PoB2 share code (`--clipboard` / `-`).
- **WeGame Import Disclosure**: When importing CN WeGame builds, always report every item in `warnings` honestly (missing passive nodes, main-skill calibration, rune thresholds, API gaps); NEVER claim lossless import.
- **Missing Local File Stop-Loss**: If a local file path returns `not found`, stop after 1 attempt, report the missing path, and ask the user for the exact path — do not retry blindly or fabricate contents.
- **Core Read Commands & Projection**:
  ```powershell
  pob2 load <source> [--target main|ref]
  pob2 import <source> [--load] [--xml-out out.xml]
  pob2 diagnose [--target main] [--overcap 20] [--chaos-floor 0] [--node-power] [--section S] [--fields F]
  pob2 summary [--target main] [--section S] [--fields F]     # Fast snapshot with PoB2 patch stamp
  pob2 audit [--target main] [--overcap 20] [--chaos-floor 0] # 4-dim dehydration + [PoB2未模拟] warnings
  pob2 compare [REF_SOURCE] [--ref-target ref] [--target main] # 5-dim Compare Power Report
  pob2 diff <source> [--target main]                          # Structural diff against another source
  pob2 items [--slot S] | pob2 skills | pob2 tree | pob2 config | pob2 notes | pob2 export [--xml]
  pob2 ground "<kw>" [--category C] [--limit 10]              # <15ms daemon-free grounding
  ```
- `--section <s1,s2>` and `--fields <p1,p2>` project core read responses; invalid field paths fail fast with exit `1` (`POE2-INVALID-FIELD`).

## 2. CoW Zero-Residue What-If
All `what-if` subcommands execute inside an in-memory CoW snapshot (`applied=false`) and roll back by default. Pass `--apply` to persist the mutation, and use `pob2 undo` / `pob2 redo` to revert. No-op mutations fail fast (`POE2-NO-OP`, exit `1`) instead of silently reporting zero delta.
- **`restoreFallback` Honest Disclosure**: If `what-if` returns a non-empty `restoreFallback` (indicating a full build re-import fallback to clear engine state drift), ALWAYS relay that string verbatim to the user — never omit or silence it.
```powershell
pob2 what-if equip --slot "Weapon 1" (--item-text "<txt>" | --item-file f | --unequip) [--weapon-swap] [--apply]
# Shorthand unequip: pob2 what-if equip --unequip "Body Armour"
pob2 what-if tree --tree-node <id> [--alloc-mode 0|1|2] [--attribute-node <id> --attribute str|dex|int] [--apply]
pob2 what-if skill --gem-group G [--gem-index I] [--gem-level N] [--gem-quality Q] [--gem-enabled true|false] [--set1 true|false] [--set2 true|false] [--apply]
pob2 what-if config [--level N] [--config-key K --config-value V] [--custom-mods "<txt>"] [--apply]
pob2 what-if apply --spec '{"config":{"level":95,"enemyLevel":82},"tree":{"tree_node":331}}' [--apply]
# Also accepts --spec-file <path> with flat or nested JSON specs
```

## 3. Core Solvers (`fix-gaps`, `spirit`, `instill`, `rune`)
```powershell
# 5-stage zero-buy attribute & resistance cap+overcap solver (NEVER equalizes Fire/Cold/Lightning)
pob2 fix-gaps [--overcap 20] [--chaos-target 0] [--apply]

# Discrete Spirit deficit rescue or forward persistent-buff knapsack
pob2 spirit [--budget 220] [--apply]

# Pareto cost-efficiency across 875 ordered amulet instillations & Distilled/Liquid emotion bridge
pob2 instill rank [--metric M] [--budget N] [--limit 15]
pob2 instill lookup "<kw>"
pob2 instill bridge "<emotion>"

# Socketable runes & Soul Cores (`--type` auto-maps armour/Focus/Shield/Buckler/Quiver; pass `--slot` for weapons/rings)
pob2 rune rank --slot S [--type T] [--base B] [--shaman]
pob2 rune inspect "<name>"
```
- **Resistance Policy Lock (`cap_plus_overcap_buffer_no_equalization`)**: Always cap elemental resistances and add overcap headroom (`--overcap 20` default) against exposure, curses, and minus-max maps; never waste affixes equalizing three resistances.
- **Spirit & Dual Weapon Set Audit**: Unreserved Spirit `< 0` means the build cannot enter maps as-is; always flag it immediately and audit Weapon Set 1 / Weapon Set 2 (`set1`/`set2`, `allocMode 0|1|2`) spirit allocations.

## 4. Lifecycle, Sandbox Recovery & CN Mirror Install
```powershell
pob2 bootstrap [--proxy URL] [--mirror URL]
pob2 status | pob2 lang [zh-CN|zh-TW|en] | pob2 update [--check] [--mirror URL] | pob2 stop | pob2 help --brief
```
- **Restricted Sandbox Permissions**: If default user data directory (`%LOCALAPPDATA%` / `~/.local/share`) returns `EACCES`/`EPERM`/`WinError 5`, set `POB2_RUNTIME_DIR=<workspace-writable-dir>` and retry. Never fabricate downloaders or hand-compute SHA1 manifests if `pob2 bootstrap` fails connectivity precheck; configure `POB2_PROXY`, `POB2_SOURCE=gitcode`, `POB2_GITHUB_MIRROR`, or `--from-dir` instead.
- **CN Direct Install via Official GitCode Mirror (Ed25519 + SHA256 enforced)**:
  ```powershell
  # Windows PowerShell
  $env:POB2_SOURCE="gitcode"; $env:POB2_GITHUB_MIRROR="https://gh-proxy.com"
  irm https://raw.gitcode.com/exilemoulei/pob4agents/raw/main/install-poe2.ps1 | iex
  pob2 bootstrap
  ```
  ```bash
  # macOS / Linux
  POB2_SOURCE=gitcode POB2_GITHUB_MIRROR=https://gh-proxy.com bash -c \
    'curl -fsSL https://raw.gitcode.com/exilemoulei/pob4agents/raw/main/install-poe2.sh | bash && pob2 bootstrap'
  ```
