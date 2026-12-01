# PoE2 Item Inspection & Crafting Solver (`pob2 item` / `pob2 craft`)

## 1. Equipment & Unique Database (`pob2 item`)
```powershell
# Inspect mod pool, open prefix/suffix slots, and PoE2 0.5.5+ legality (`--file -` reads stdin)
pob2 item inspect [--slot S | --text "<txt>" | --file f] [--base B] [--ilvl 82]

# Rank unique items for a slot (JSON output key: `results`)
pob2 item db --slot S [--sort CombinedDPS|TotalEHP] [--limit 15] [--no-sanctified]
```

## 2. PoE2 `0.5.5+` Crafting Solver (`pob2 craft`)
> **Flag Contract**: Crafting target mods ALWAYS use repeatable `--want` (NEVER `--target`; `--target` selects the daemon build slot `main`/`ref`).

```powershell
# Standalone base summary works via `--base` without clipboard text
pob2 craft inspect [--text "<txt>" | --file f | --base B [--ilvl 82]]

# Single-step hit probability or full outcome breakdown
pob2 craft odds --base "<Base>" --ilvl 82 (--want "T1 Spell Damage" [--want ...] | --outcomes) [--lever L] [--omen O]

# Multi-step MDP crafting route from a base item (supports Buy-vs-Craft `--buy-price`)
pob2 craft plan --base "<Base>" --ilvl 82 --want "<mod>" [--want ...] [--base-cost 2] [--buy-price P] [--exclude X]

# Optimal next action on an existing rare/magic item (`--protect-existing` guards current keeper mods)
pob2 craft next (--text "<txt>" | --file f) --want "<mod>" [--want ...] [--protect-existing] [--buy-price P]
```

## 3. PoE2 `0.5.5+` Crafting Legality & Clipboard Guardrails
- **Mod Slot Limits**:
  - Maximum **1 `Crafted` mod slot** per item; a **Fractured** mod still occupies that `Crafted` lock slot.
  - **`Desecrated`** mod is tracked independently (max 1).
- **Removed / Non-Existent PoE1 & Legacy Tools**:
  - Orb of Scouring, Orb of Alteration, Homogenising Omens, and Recombinator do **not** exist in PoE2 `0.5.5+`.
  - Respect `0.5.5+` resistance override lines and **`Sanctified` (`0.78x-1.22x`)** roll bounds.
- **Trilingual Clipboard Parsing (`zh-CN` / `zh-TW` / `en`)**:
  - `pob2 item inspect` and `pob2 craft inspect|next` parse EN, zh-CN, and zh-TW Ctrl+C item text via `--text` or `--file` (`-` for stdin).
