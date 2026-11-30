# Changelog

## v0.11.2

### 中文

本次为小版本，包含一个新特性和若干修复：
1. 新增「按需更新日志」：版本说明可以标记为需要告知用户，升级后第一次正常命令会一次性显示，且只显示一次；常规修 bug 的小版保持静默。`pob changelog` 新增 `--announced-only` 与 `--mark-seen`，`--json` 输出带 `announced` 字段；`pob self-update`、`install.ps1`、`install.sh` 升级时按同一规则处理，没标记就不弹任何东西。想彻底关掉提示可设 `POB_NO_CHANGELOG_NOTICE=1`。
2. `pob timeless`：并发上限提到 8 路并加了内存护栏（约 1.3 GB/引擎，超出自动降到安全值）；新增 `--notable` 纯查表即时筛选与 `--lut-only`，可先把候选种子按 Notable 权重秒筛，再交给无头 PoB 精算；`--mod` 的帮助文案纠偏，明确它只给珠宝自身加词缀、不做 Notable 过滤。
3. `pob trade` 全线的 `--mode` 锁定 Instant Buyout（`securable`），不再产出 In-Person 私聊模式的结果。
4. `pob map-regex` 改为用无头 PoB 对整套构筑做词缀模拟，按实际影响判定安全词缀，不再只看单条词缀。
5. 新增离线的最低兼容 PoB 版本校验（当前 `2.69.0`）：本地引擎版本过低时直接给出明确提示，而不是静默算出错误的数值。

### English

This is a small release focused on bug fixes, plus one new feature:
1. Added opt-in release notes: a version entry can be marked for announcement and is shown once, on the first normal command after an upgrade; routine bug-fix releases stay silent. `pob changelog` gains `--announced-only` and `--mark-seen`, and `--json` now reports `announced` per entry; `pob self-update`, `install.ps1` and `install.sh` follow the same rule on upgrades and print nothing when no entry is marked. Set `POB_NO_CHANGELOG_NOTICE=1` to disable the notice entirely.
2. `pob timeless`: the worker ceiling is raised to 8 with a memory guardrail (about 1.3 GB per engine; higher values are clamped), plus a new `--notable` instant lookup-table screening and `--lut-only` so candidate seeds are ranked by notable weight before headless PoB runs; the `--mod` help text now says plainly that it only adds mods to the jewel itself and is not a notable filter.
3. `pob trade` locks `--mode` to Instant Buyout (`securable`) across the board; in-person listings are no longer returned.
4. `pob map-regex` now judges affixes with headless PoB affix simulations against the whole build instead of looking at single mods.
5. Added an offline minimum compatible PoB version check (currently `2.69.0`): a too-old local engine gets an explicit hint instead of silently wrong numbers.

## v0.11.1

### 中文

本次为小版本，主要修 bug：
1. `pob tree prune` 不再把血魔法、苦行者这类「抽掉之后回蓝/回血转负」的关键天赋当成安全分支推荐（守护进程里的 CWS 循环也会被识别为不可动）。
2. `pob tree prune` 现在按最坏情况下的 DPS/EHP 损失排序，损失过大的分支直接标为不安全，不再给一个笼统的「安全」结论。
3. 修了守护进程在提前回 4xx 时没有排空小请求体的问题。
4. 新增 `pob changelog`：首装或升级后可以直接看更新说明（中英双语，随包内置，不联网）。

### English

This is a small release focused on bug fixes:
1. `pob tree prune` no longer recommends keystones such as Blood Magic or The Agnostic as SAFE when removing them turns net mana/life regen negative (a Cast when Stunned loop is now recognised as untouchable too).
2. `pob tree prune` now ranks branches by worst-case DPS/EHP loss and flags large losses as unsafe instead of returning a blanket "safe" verdict.
3. Fixed the daemon not draining small request bodies before an early 4xx response.
4. Added `pob changelog`: read the release notes right after a fresh install or an upgrade (bilingual, bundled in the package, no network).

## v0.11.0
<!-- announce -->

### 中文

0.11 新增功能
1.大幅优化了购物体验，现在生成全身装备的购买链接的速度大幅提升了！
2.现在自动脱去bd水分的功能更准确了
3.引入了造价估算功能，现在不用问主播主播这bd到底多少造价了
4.添加找星团功能，现在会直接找到你要的两个点都在外头的完美星团了！
5.大幅优化了装备查询体验，更精准了
6.pob的红字（不生效）词条现在也会被agent考虑进去了
7.现在更会考虑装备天赋之间的联动了
8.现在默认会按照dps排序来选取装备
9.国服账号导入之后会考虑星团和各种跳点珠宝的配置了（不是100%准确，请记得导出pob链接来确认）
10.纹身识别功能更好了，现在能精准的告诉你还有哪些小天赋点可以换成纹身
11.改进了召唤bd的计算支持
12.找到永恒珠宝的同时还能帮你立刻查价格了
修了啥
说实话，太多我看不过来，密密麻麻几十条
最重要的：
修好了快速模型会在原地兜圈子不调用pob，反而是自己重新实现了一遍本工具功能（而且写的烂完了）来应付用户需要，导致浪费天量token的问题
（我想破头都想不出来还能有这种bug）
以上就是本次更新的具体内容，本插件永久免费开源，由b站@流放降临-某雷 维护，喜欢的话来点个star吧！
项目地址：https://github.com/exilemoulei/pob4agents

### English

0.11 What's New
1. Massively improved the shopping experience — generating trade links for a full set of gear is way faster now!
2. Auto-dewatering (stripping inflated PoB configs) is now noticeably more accurate
3. Added build cost appraisal — no more asking streamers how much a build costs
4. Added Cluster Jewel finder — searches directly for perfect clusters with both target notables in the front!
5. Massively improved gear search — much sharper and more accurate
6. Red (unparsed/inactive) PoB mod lines are now considered by the agent too
7. Much better awareness of synergies between gear and the passive tree
8. Gear recommendations now default to sorting by DPS
9. CN profile imports now take Cluster Jewels and radius/jump jewels into account (not 100% exact — export a PoB link to double-check)
10. Better Tattoo recognition — accurately tells you which small passive nodes can still be swapped to Tattoos
11. Improved calculation support for Minion builds
12. Timeless Jewel search can now look up live prices right away
What Was Fixed
Honestly, way too many to list — dozens of fixes.
The biggest one:
Fixed a bug where fast models would loop in place instead of calling pob, instead trying to re-implement our tool's features themselves (and doing a terrible job of it) to answer the user, burning an astronomical number of tokens.
(I still can't wrap my head around how a bug like that could even exist.)
That's everything in this update! Permanently free and open-source, maintained by @moulei (https://www.youtube.com/@moulei) — if you like it, drop a Star on GitHub!
https://github.com/exilemoulei/pob4agents
