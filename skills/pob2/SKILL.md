---
name: pob-poe2
description: PoE2 (流放之路2/降临) headless PoB2 (`pob2`): diagnose, audit, what-if, craft, securable trade2, WeGame, Spirit/instill/rune. 精魂 护符 涂灌 符文 做装 市集 预兆 渎灵 神圣化 Waystone Charm Omen.
---

# PoE2 0.5.5+ Headless PoB2 Skill (`pob24agents`, command `pob2`)

> **MANDATORY INPUT RED LINE**: **严禁将聊天框贴入的长导出码原样复写进文件**或拼入超长命令行参数（烧爆上下文 / 触发 `WinError 206`）。
> 长导出码请引导用户改贴分享链接（`pobb.in`/`poe2db.tw`/`poe.ninja/poe2`/`maxroll`/WeGame）或自行存为本地文件后再传路径（`pob2 load build.xml`）。
> 单件装备文本可用 `--file -`（stdin）；严禁回显原文或 Cookie。

## 1. Provenance, Isolation & PoE2 Domain Iron Laws
1. **Measured Numbers Only**: Every DPS, EHP, max-hit, resistance, Spirit, and craft odd MUST come from `pob2` output. Never guess from memory or apply PoE1 rules.
2. **PoE2 `0.5.5+` Rule Boundaries (Never Confuse With PoE1)**:
   - **Defenses**: Armour BEFORE Ele Res; 50% base Block cap; Deflection; Chaos **2x** vs ES; Bleed & Poison bypass ES.
   - **Conversion & Quality**: Two-step final-type conversion only (no multi-stage scaling); Quality = **1% MORE**.
   - **Skills & Spirit**: `gemFamily` 1-copy per skill; normal supports stack while Lineage (`isLineage`) & global reservation supports are 1-copy; Meta Energy replaces fixed trigger ticks.
   - **Loadout**: Spirit pool (`Spirit - SpiritUnreserved`), `Charm 1..3`, Dual Weapon Sets (`allocMode 0|1|2`, `set1`/`set2`).
   - **Crafting**: Max **1 `Crafted` mod slot** (fractured occupies it; `Desecrated` max 1). No Scouring, Alteration, Homogenising Omens, or Recombinator. `Sanctified` scales `0.78x-1.22x`.
3. **Ground Uncertain Mechanics**: Call `pob2 ground "<kw>"` (`<15ms`, daemon-free) first; tag unmodeled mechanics **`[PoB2未模拟]`** instead of guessing.
4. **Resistance Iron Law (Cap + Overcap, Never Equalize)**: Target cap + overcap headroom (`--overcap 20`, `--chaos-floor`/`--chaos-target`). **Never equalize** Fire/Cold/Lightning ("禁止三抗配平").
5. **Trade2 `securable` Lock**: All `pob2 trade` links/searches hard-lock Instant Buyout (`status.option="securable"`). Never In-Person whispers or `--status` overrides.
6. **`POB2_*` Env Isolation**: Use `POB2_POESESSID` (`POB2_POE_COOKIE`), `POB2_PROXY`, `POB2_RUNTIME_DIR`, `POB2_GITHUB_MIRROR`, `POB2_SOURCE`. Never pass cookies via argv or print secrets.

## 2. Core Workflow & Command Index
Workflow: `load`/`import` -> `diagnose`/`audit` -> `what-if`/solvers -> `--apply` (`undo`/`redo`) -> `export`.

### Build I/O & Inspection (`--section` / `--fields` on core reads)
```powershell
pob2 load <source> [--target main|ref]                 # URL, WeGame, local XML/code file
pob2 import <source> [--load] [--xml-out out.xml]      # Decode/convert (incl. CN WeGame)
pob2 diagnose [--target main] [--overcap 20] [--chaos-floor 0] [--node-power] [--section S] [--fields F]
pob2 summary [--target main] [--section S] [--fields F]
pob2 audit [--target main] [--overcap 20] [--chaos-floor 0]
pob2 compare [REF] [--ref-target ref] [--target main]
pob2 diff <source> [--target main]
pob2 items [--slot S] | pob2 skills | pob2 tree | pob2 config | pob2 notes
pob2 export [--xml] | pob2 ground "<kw>" [--category C] [--limit 10]
```

### CoW Zero-Residue What-If (Rolls back by default; `--apply` persists; `undo`/`redo` reverts)
```powershell
pob2 what-if equip --slot S (--item-text T | --item-file f | --unequip) [--weapon-swap true|false] [--apply]
pob2 what-if tree --tree-node <id> [--alloc-mode 0|1|2] [--isolated-node] [--attribute-node <id> --attribute str|dex|int] [--apply]
pob2 what-if skill --gem-group G [--gem-index I] [--gem-level N] [--gem-quality Q] [--set1 true|false] [--set2 true|false] [--apply]
pob2 what-if config [--level N] [--config-key K --config-value V] [--custom-mods T] [--apply]
pob2 what-if apply (--spec '<json>|@file' | --spec-file f) [--apply]
```

### Solvers, Trade2 & Crafting
```powershell
pob2 item inspect [--slot S | --text T | --file f] [--base B] [--ilvl 82]
pob2 item db --slot S [--sort CombinedDPS|TotalEHP] [--limit 15] [--no-sanctified]
pob2 instill rank [--metric M] [--budget N] | pob2 instill lookup "<kw>" | pob2 instill bridge "<emo>"
pob2 rune rank --slot S [--type T] [--base B] [--shaman] | pob2 rune inspect "<name>"
pob2 fix-gaps [--overcap 20] [--chaos-target 0] [--apply]
pob2 spirit [--budget 220] [--apply]
pob2 trade link --slot S [--league L] [--budget N --currency exalted|divine] [--no-check]
pob2 trade recommend --slot S [--league L] [--budget N] [--ehp-weight W] [--fetch 20] [--limit 5]
pob2 craft inspect [--text T | --file f | --base B [--ilvl 82]]
pob2 craft odds --base "<Base>" --ilvl 82 (--want "<mod>" | --outcomes) [--lever L] [--omen O]
pob2 craft plan --base "<Base>" --ilvl 82 --want "<mod>" [--base-cost 2] [--buy-price P]
pob2 craft next (--text T | --file f) --want "<mod>" [--protect-existing] [--buy-price P]
```

### Lifecycle & Language
```powershell
pob2 bootstrap [--from-dir DIR] [--proxy URL] [--mirror URL] [--force]
pob2 status [--no-start] | pob2 lang [zh-CN|zh-TW|en]
pob2 update [--check] [--mirror URL] | pob2 stop | pob2 help --brief
```

## 3. Slot Contract, Output & Exit Codes
- **Build vs Gear Slots**: `--target SLUG` selects daemon build slot (`main`, `ref`; default `POB2_SLOT`/`main`).
  `--slot SLOT` selects gear slot (`Weapon 1..2`, `Weapon 1..2 Swap`, `Helmet`, `Body Armour`, `Gloves`, `Boots`, `Amulet`, `Ring 1..3`, `Belt`, `Flask 1..2`, `Charm 1..3`).
- **Crafting Goals**: Always use repeatable `--want` (NEVER `--target`).
- **Output**: Markdown default; `--json` (`--compact`, `--out <file>`); `--section`/`--fields` fails fast on unknown paths (exit `1`).
- **Exit Codes**:
  - `0`: Success.
  - `1`: Request, parameter, guardrail, or invalid-field error (`--json`: structured JSON stdout, empty stderr).
  - `5`: Local daemon/LuaJIT fault (`pob2 status`; recover via `pob2 stop` or `pob2 bootstrap`).

## 4. Deep Reference Guides (Load On Demand)
- Build I/O, CoW `what-if`, solvers, CN GitCode install & `POB2_RUNTIME_DIR`: `references/audit-and-whatif.md`
- `pob2 item` & `pob2 craft` flags, PoE2 `0.5.5+` legality & clipboard rules: `references/craft-and-items.md`
- `pob2 trade` (`--ehp-weight`, `securable`, `POB2_POESESSID` auth & scope): `references/trade.md`
