---
name: pob-poe2
description: PoE2 (流放之路2/降临) headless PoB2 (`pob2`): diagnose, audit, what-if, craft, securable trade2, WeGame, Spirit/instill/rune. 精魂 护符 涂灌 符文 做装 市集 预兆 渎灵 神圣化 Waystone Charm Omen.
---

# PoE2 0.5.5+ Headless PoB2 (`pob2`)

> **RED LINE**: **严禁将聊天框贴入的长导出码原样复写进文件**或拼入超长命令行参数（防 `WinError 206`）。
> 长码请让用户改贴链接（`pobb.in`/`poe2db.tw`/`poe.ninja/poe2`/`maxroll`/WeGame）或本地文件路径（`pob2 load build.xml`）。
> 单件装备文本可用 `--file -`（stdin）；严禁回显原文或 Cookie。

## 1. Provenance, Isolation & PoE2 Rules
1. **Measured Only**: Every DPS, EHP, max-hit, res, Spirit, and craft odd MUST come from `pob2` output; never guess or apply PoE1 rules.
2. **PoE2 `0.5.5+` Rules (Not PoE1)**:
   - **Defenses**: Armour BEFORE Ele Res; 50% base Block cap; Deflection; Chaos **2x** vs ES; Bleed & Poison bypass ES.
   - **Conversion/Quality**: Two-step final-type conversion only (no multi-stage); Quality = **1% MORE**.
   - **Skills/Spirit**: `gemFamily` 1-copy/skill; normal supports stack, Lineage (`isLineage`) & global reservation supports 1-copy; Meta Energy replaces fixed trigger ticks.
   - **Loadout**: Spirit pool (`Spirit - SpiritUnreserved`), `Charm 1..3`, Dual Weapon Sets (`allocMode 0|1|2`, `set1`/`set2`).
   - **Crafting**: Max **1 `Crafted` mod slot** (fractured occupies it; `Desecrated` max 1). No Scouring, Alteration, Homogenising Omens, or Recombinator. `Sanctified` scales `0.78x-1.22x`.
3. **Ground Mechanics**: Run `pob2 ground "<kw>"` (`<15ms`, daemon-free) first; tag unmodeled mechanics **`[PoB2未模拟]`**.
4. **Resists (Cap + Overcap, Never Equalize)**: Use `--overcap 20`, `--chaos-floor`/`--chaos-target`. **Never equalize** Fire/Cold/Lightning ("禁止三抗配平").
5. **Trade2 `securable` Lock**: `pob2 trade` hard-locks Instant Buyout (`status.option="securable"`); no In-Person whispers or `--status` overrides.
6. **`POB2_*` Env**: `POB2_POESESSID` (`POB2_POE_COOKIE`), `POB2_PROXY`, `POB2_RUNTIME_DIR`, `POB2_GITHUB_MIRROR`, `POB2_SOURCE`. Never pass cookies in argv or print secrets.

## 2. Core Workflow & Command Index
Workflow: `load`/`import` -> `diagnose`/`audit` -> `what-if`/solvers -> `--apply` (`undo`/`redo`) -> `export`.

### Build I/O & Inspection (`--section` / `--fields` on core reads)
```powershell
pob2 load <source> [--target main|ref]            # URL, WeGame, local XML/code
pob2 import <source> [--load] [--xml-out out.xml] # Decode/convert (incl. WeGame)
pob2 diagnose [--target main] [--overcap 20] [--chaos-floor 0] [--node-power] [--section S] [--fields F]
pob2 summary [--target main] [--section S] [--fields F]
pob2 audit [--target main] [--overcap 20] [--chaos-floor 0]
pob2 compare [REF] [--ref-target ref] [--target main]
pob2 diff <source> [--target main]
pob2 items [--slot S] | pob2 skills | pob2 tree | pob2 config | pob2 notes
pob2 export [--xml] | pob2 ground "<kw>" [--category C] [--limit 10]
```

### CoW What-If (Rolls back by default; `--apply` persists; `undo`/`redo` reverts)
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
- **Build vs Gear**: `--target SLUG` = build slot (`main`, `ref`; default `POB2_SLOT`/`main`).
  `--slot SLOT` = gear (`Weapon 1..2`, `Weapon 1..2 Swap`, `Helmet`, `Body Armour`, `Gloves`, `Boots`, `Amulet`, `Ring 1..3`, `Belt`, `Flask 1..2`, `Charm 1..3`).
- **Craft Goals**: Repeatable `--want` (NEVER `--target`).
- **Output**: Markdown default; `--json` (`--compact`, `--out <file>`); invalid `--section`/`--fields` exits `1`.
- **Exit Codes**: `0` OK; `1` request/param/guardrail/field error (`--json`: JSON stdout, empty stderr); `5` daemon/LuaJIT fault (`pob2 status`, recover: `pob2 stop` / `pob2 bootstrap`).

## 4. Reference Guides (Load On Demand)
- Build I/O, CoW `what-if`, solvers, CN GitCode install & `POB2_RUNTIME_DIR`: `references/audit-and-whatif.md`
- `pob2 item` & `pob2 craft` flags, PoE2 `0.5.5+` legality & clipboard rules: `references/craft-and-items.md`
- `pob2 trade` (`--ehp-weight`, `securable`, `POB2_POESESSID` auth & scope): `references/trade.md`
