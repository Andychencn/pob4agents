---
name: pob-poe2
description: PoE2 (Path of Exile 2, 流放之路2/降临) headless PoB2 (pob2): diagnose, what-if, craft, securable trade, tablet/relic, WeGame, Spirit/instill/rune. 精魂 护符 涂灌 符文 做装 市集 碑牌 石板 圣物 预兆 Waystone Charm Omen.
---

# PoE2 Headless PoB2 Skill (`pob24agents`, command `pob2`)

> **MANDATORY INPUT RED LINE**: **严禁将聊天框贴入的长导出码原样复写进文件**或拼入命令行参数（`> 4,096` 字符裸内联会被硬拒且烧爆上下文 / 触发 `WinError 206`）。
> 长导出码或 XML 一律改用 `--clipboard`、`@file` 或 `-` stdin（`pob2 load --clipboard` / `pob2 load @build.xml` / `pob2 import -`），严禁回显原文、剪贴板或 Cookie。

## 1. Provenance, Isolation & PoE2 Domain Iron Laws
1. **Measured Numbers Only**: Every DPS, EHP, max-hit, resistance, Spirit, and craft odd MUST come from `pob2` output. Never guess from memory or apply PoE1 rules.
2. **PoE2 `0.5.5+` / `1.0` Boundaries**:
   - **Defenses**: Armour BEFORE Ele Res; 50% base Block cap; Deflection; Chaos 2x vs ES; Bleed & Poison bypass ES.
   - **Conversion & Quality**: Two-step final-type conversion only; Quality = **1% MORE**.
   - **Skills & Spirit**: `gemFamily` 1-copy per skill; normal supports stack while Lineage (`isLineage`) & global reservation supports are 1-copy; Meta Energy replaces fixed trigger ticks.
   - **Loadout**: Spirit pool, `Charm 1..3`, and Dual Weapon Sets (`allocMode 0|1|2`, `set1`/`set2`) are first-class.
   - **Crafting**: Max **1 `Crafted` mod slot** (fractured occupies it; `Desecrated` max 1). No Scouring, Alteration, Homogenising Omens, or Recombinator. `Sanctified` scales `0.78x-1.22x`.
3. **Ground Uncertain Mechanics**: Call `pob2 ground "<kw>"` (`<15ms`, daemon-free) first; tag unmodeled mechanics **`[PoB2未模拟]`** instead of guessing.
4. **Resistance Iron Law (`cap_plus_overcap_buffer`)**: Target cap + overcap headroom (`--overcap 20`, `--chaos-floor`/`--chaos-target`). **Never equalize** Fire/Cold/Lightning ("禁止三抗配平").
5. **Trade2 `securable` Lock**: All `pob2 trade` and `pob2 tablet` links/searches hard-lock Instant Buyout (`status.option="securable"`). Never In-Person whispers or `--status` overrides.
6. **`POB2_*` Env Isolation**: Use `POB2_POESESSID` (intl/tw), `POB2_CN_POESESSID` (cn), `POB2_PROXY`, `POB2_RUNTIME_DIR`, `POB2_GITHUB_MIRROR`, `POB2_SOURCE`. Never pass cookies via argv or print secrets.

## 2. Core Workflow & Command Index
Workflow: `load`/`import` -> `diagnose`/`audit` -> `what-if`/solvers -> `--apply` (`undo`/`redo`) -> `export`.

### Build I/O & Inspection (`--section` / `--fields` on core reads)
```powershell
pob2 load <source> [--target main|ref]                 # --clipboard, @file, -, URL, WeGame
pob2 import <source> [--load] [--xml-out out.xml]      # Decode/convert (incl. CN WeGame)
pob2 diagnose [--target main] [--overcap 20] [--chaos-floor 0] [--node-power] [--section S] [--fields F]
pob2 summary [--target main] [--section S] [--fields F]
pob2 audit [--target main] [--overcap 20] [--chaos-floor 0]
pob2 compare [REF] [--ref-target ref] [--target main]
pob2 diff <source> [--target main]
pob2 items [--slot S] | pob2 skills | pob2 tree | pob2 config | pob2 notes
pob2 export [--xml]
pob2 ground "<kw>" [--category C] [--limit 10]
```

### CoW Zero-Residue What-If (Rolls back by default; `--apply` persists; `undo`/`redo` reverts)
```powershell
pob2 what-if equip --slot S (--item-text T | --item-file f | --unequip) [--weapon-swap] [--apply]
pob2 what-if tree --tree-node <id> [--alloc-mode 0|1|2] [--attribute-node <id> --attribute str|dex|int] [--apply]
pob2 what-if skill --gem-group G [--gem-index I] [--gem-level N] [--gem-quality Q] [--set1|--set2] [--apply]
pob2 what-if config [--level N] [--config-key K --config-value V] [--custom-mods T] [--apply]
pob2 what-if apply (--spec '<json>' | --spec-file f) [--apply]
```

### Solvers, Trade2, Tablets & Crafting
```powershell
pob2 item inspect [--slot S | --text T | --file f] [--base B] [--ilvl 82]
pob2 item db --slot S [--sort CombinedDPS|TotalEHP] [--limit 15] [--no-sanctified]
pob2 instill rank [--metric M] [--budget N]
pob2 instill lookup "<kw>" | pob2 instill bridge "<emo>"
pob2 rune rank --slot S [--type T] [--base B] [--shaman]
pob2 rune inspect "<name>"
pob2 fix-gaps [--overcap 20] [--chaos-target 0] [--apply]
pob2 spirit [--budget 220] [--apply]
pob2 trade link --slot S [--league L] [--budget N --currency exalted|divine] [--no-check]
pob2 trade recommend --slot S [--league L] [--budget N] [--ehp-weight W] [--fetch 20] [--limit 5]
pob2 tablet <plan|inspect|regex> [--realm intl|tw|cn]
pob2 craft inspect [--text T | --file f | --base B [--ilvl 82]]
pob2 craft odds --base "<Base>" --ilvl 82 --want "<mod>" [--lever L] [--omen O]
pob2 craft plan --base "<Base>" --ilvl 82 --want "<mod>" [--base-cost 2] [--buy-price P]
pob2 craft next (--text T | --file f) --want "<mod>" [--protect-existing] [--buy-price P]
```

### Lifecycle & Language
```powershell
pob2 bootstrap [--proxy URL] [--mirror URL]
pob2 status | pob2 lang [zh-CN|zh-TW|en]
pob2 update [--check] [--mirror URL] | pob2 stop | pob2 help --brief
```

## 3. Slot Contract, Output & Exit Codes
- **Build vs Gear Slots**: `--target SLUG` picks daemon build slot (`main`, `ref`; default `POB2_SLOT`/`main`).
  `--slot SLOT` picks gear slot (`Weapon 1..2`, `Weapon 1..2 Swap`, `Helmet`, `Body Armour`, `Gloves`, `Boots`, `Amulet`, `Ring 1..3`, `Belt`, `Flask 1..2`, `Charm 1..3`).
- **Crafting Goals**: Always use repeatable `--want` (NEVER `--target`).
- **Output**: Markdown default; `--json` (`--compact`, `--out <file>`); `--section`/`--fields` fails fast on unknown paths (exit `1`).
- **Exit Codes**:
  - `0`: Success.
  - `1`: Request, parameter, guardrail, or invalid-field error (`--json`: structured JSON stdout, empty stderr).
  - `5`: Local daemon/LuaJIT fault (`pob2 status`; recover via `pob2 stop` or `pob2 bootstrap`).

## 4. Deep Reference Guides (Load On Demand)
- Build I/O, CoW `what-if`, solvers, CN GitCode install & `POB2_RUNTIME_DIR`: `references/audit-and-whatif.md`
- `pob2 item` & `pob2 craft` flags, PoE2 `0.5.5+` legality & `stale-base`: `references/craft-and-items.md`
- `pob2 trade` (`--ehp-weight`, `securable`, `POB2_*` auth) & `pob2 tablet`/Relics: `references/trade-and-tablets.md`
