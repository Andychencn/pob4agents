---
name: pob-poe2
description: PoE2 (流放之路2/降临) headless PoB2 (`pob2`): diagnose, what-if, craft, securable trade, tablet/relic, WeGame, Spirit/instill/rune. 精魂 护符 涂灌 符文 PoE2做装 PoE2市集 碑牌 石板 圣物 预兆 Waystone Charm Omen.
---

# PoE2 Headless PoB2 Skill (`pob4agents2`, `pob2`)

> **首屏红线**
> 1. **默认 Markdown 优先**：`load`/`diagnose`/`skills`/`items`/`spirit` 直读紧凑 Markdown；展开全部红字直跑 `diagnose --all-red`，禁 `export --xml` 手解。
> 2. **禁 `/tmp` 拆 JSON**：**严禁把 `--json`/`--fields` 重定向 `/tmp/*.json` 再用 `python -c`/`node -e` 拆解**（Win Git Bash 易路径错位且猜字段报错）。
> 3. **体检步数收口（5–8 步）**：常规体检限 **5–8 步**拿齐 `load`→`diagnose`→`items`/`skills`/`spirit` 即答；命中 `RED-TEXT-GATE` **直接按已有 Markdown 停闸确认**，禁续跑 `summary`/`audit`/`--help` 或遍历 `item inspect`（初诊至多查 1–2 个可疑核心槽）。
> 4. **禁 `;`/`&&` 串烧 + 慢命令单跑**：每条 `pob2` 单跑，禁 `;`/`&&` 拼接（防截断落盘或超 10s）；`load <url>`、`diagnose --node-power`、`trade recommend` 等慢命令务必单跑。
> 5. **禁整块回读截断文件**：输出落盘（`output.txt`）禁整块 `read_file`，改默认 Markdown、`--fields`/`--section` 或极小切片。
> 6. **禁复写长码 + 权限逃生**：`>4,096` 字符导出码走 `--clipboard`/`@file`/`-` stdin，禁回显原文/Cookie；`%LOCALAPPDATA%` 权限错（`POE2-RUNTIME-DIR-PERMISSION`/`EACCES`）设 `POB2_RUNTIME_DIR=<工作区>/.pob2-runtime`。

## 1. 实证执行红线（CLI 契约与止损）
1. **禁翻源码 / 禁裸 `--json`**：需机器字段用 `--json --fields a,b`/`--section` 或查 `references/`，禁裸 `--json`，**禁读 `node_modules`/`poe2/packages`/引擎源码**。
2. **查两次无果即 `[PoB2未模拟]`**：`ground`/`item inspect`/`db` 至多查 2 次无建模（碑牌充能、3 合 1），**即标 `[PoB2未模拟]` 仅列已确认事实，禁盲探**；缺本地文件试 1 次即停。
3. **CoW `restoreFallback` 转述**：`what-if` 默认 `applied=false` 内存试算；**非空 `restoreFallback` 必原样转述，禁漏报**。
4. **信封与错误码**：成功 `{"ok":true,"game":"poe2",...}`（`rc=0`）；失败 `{"ok":false,"game":"poe2","errorKind","code":"POE2-...","error"}`（`rc=1`，连码汇报）。
   - `POE2-REQUEST-ERROR`/`POE2-INVALID-ARGS`/`POE2-INVALID-FIELD`/`POE2-NO-BUILD`（`rc=1`）：参数、空槽或字段非法。
   - `POE2-UNKNOWN-BASE`/`POE2-CROSS-GAME-BLOCK`/`POE2-NO-OP`/`POE2-CLI-MIGRATION`（`rc=1`）：基底、PoE1 拦截、空试算或旧命令；`rc=5` 引擎故障（`status`/`stop`/`bootstrap`）。
5. **红字闸门**：`redTextGate.required=true` 先停问，**禁跑 `instill rank`/`rune rank`/`diagnose --node-power`/`fix-gaps`/换装/市集等下游**，禁自填 `--red-text-ack` 或塞 `--custom-mods`（见 `references/`）。

## 2. PoE2 `0.5.5+` / `1.0` 核心铁律
- **实测唯一真源**：DPS/EHP/抗性/精魂/做装概率必出自 `pob2`，禁估算或套 PoE1。
- **防御/转化/技能**：护甲先于元素抗；格挡上限 50%；Deflection；混沌对 ES 2x；流血/中毒穿透 ES；两步终态转化；品质 = **1% MORE**；`gemFamily` 单技能限 1，普通辅助可叠加，Lineage 与全局保留限 1。
- **抗性铁律（`cap_plus_overcap_buffer`）**：满抗 + 溢抗冗余（`--overcap 20`、`--chaos-floor`/`--chaos-target`），**严禁三抗配平**。
- **精魂与双武器组**：未保留精魂 `< 0` 不可进图并做 WS1/WS2 切套审计（`allocMode 0|1|2`, `set1`/`set2`, `Charm 1..3`）。
- **做装铁律**：`0.2.1+` `T1` 最强；Greater/Perfect 地板（蜕变·增幅 `55/70`，富豪·崇高·混沌 `35/50`）；点金仅白装变 4 词稀有；单件 1 条 `Crafted`（破裂占槽，`Desecrated` 限 1）；无重铸/改造/同化预兆/合成器；`Sanctified` `0.78x-1.22x`。
- **WeGame 与 Trade2**：WeGame 如实转述 `warnings`（断连节点、主技能校准、非萨满 Bonded、API 缺项）。`trade`/`tablet` 硬锁 `securable` 一口价，禁密语/`--status`；Cookie 走 `POB2_POESESSID`/`POB2_CN_POESESSID`。

## 3. 核心命令与 `0.4 -> 0.5` 迁移速查（`--target` 构筑槽，`--slot` 装备槽）
- **迁移**：`uniques -> item db`｜`rank-instill -> instill rank`｜`what-if <equip|tree|skill|config|apply>`｜`craft --want`。
```powershell
pob2 load <src> [--target main|ref] | pob2 import <src> [--load] [--xml-out f] # --clipboard/@file/-/URL/WeGame
pob2 diagnose [--overcap 20] [--chaos-floor 0] [--node-power] [--all-red] [--section S] [--fields F]
pob2 summary [--section S] [--fields F] | pob2 audit [--overcap 20] [--chaos-floor 0]
pob2 compare [REF] [--ref-target ref] | pob2 diff <src> | pob2 ground "<kw>" [--limit 10]
pob2 items [--slot S] | pob2 skills | pob2 tree | pob2 config | pob2 notes | pob2 export [--xml]
pob2 what-if <equip|tree|skill|config|apply> ... [--apply] # CoW 默认回滚; undo/redo 撤销
pob2 item inspect [--slot S|--text T|--file f] [--base B] [--ilvl 82] | pob2 item db --slot S [--limit 15]
pob2 instill <rank|lookup|bridge> | pob2 rune <rank|inspect> --slot S
pob2 fix-gaps [--overcap 20] [--chaos-target 0] [--apply] | pob2 spirit [--budget 220] [--apply]
pob2 trade <link|recommend> --slot S [--league L] [--budget N] [--ehp-weight W]
pob2 tablet <plan|inspect|regex> [--realm intl|tw|cn] | pob2 regex waystone --avoid "<词>" | --list # 无需 --target
pob2 craft <inspect|odds|plan|next> --base "<Base>" --ilvl 82 --want "<mod>" [--buy-price P]
pob2 bootstrap [--proxy URL] [--mirror URL] | pob2 update [--check [--cli]] | pob2 status [--no-start] | pob2 lang [zh-CN|zh-TW|en] | pob2 stop
```

## 4. 按需深潜参考（不预读）
- I/O、CoW `what-if`、`restoreFallback`、WeGame `warnings`、求解器与沙箱安装：`references/audit-and-whatif.md`
- `pob2 item`/`craft` 参数、`0.2.1+` 词级地板、`0.5.5+` 合法性与 `stale-base`：`references/craft-and-items.md`
- `pob2 trade`（`--ehp-weight`、`securable`、`POB2_*` 认证）与 `pob2 tablet`/圣物：`references/trade-and-tablets.md`
