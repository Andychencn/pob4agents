# Changelog (`pob4agents2` / `pob2`)

## v0.1.3

### 中文

- 弱网安装加固：`--mirror` 下先探测 `raw.githubusercontent.com` 直连再决定是否走镜像；`.staging` 按 SHA-1 断点续传并原子落盘；HTTP 429/503 尊重 `Retry-After` 并动态降并发（12→4→2，可用 `POB2_DOWNLOAD_CONCURRENCY` 覆盖）；大包改 25 秒空闲读超时、元数据放宽至 18 秒，超时统一归为网络错误码。
- GitCode 全链路双归档：`pob2-engine.zip` 与 `pob2-zh-pack.zip` 随 `poe2-v*` 发布，纳入 `SHA256SUMS.txt` 与 Ed25519 验签；`pob2 bootstrap` / `pob2 update --source gitcode`（或 `POB2_SOURCE=gitcode`）零 GitHub 请求完成安装与更新，缺件或验签失败即中止。
- `pob2 ground --verify` 在未载入构筑且无冲突（`needs_review=0`、`unprobed>0`）时返回 0 并如实提示未探查数量，新增 `--strict` 恢复严格失败。
- 导入器对瞬时网络错误仅在 GET 上重试一次，不再作用于写操作。
- `pob2 items` Markdown 增加空槽位摘要；`pob2 tree` 的 rank-wheels 与 inspect Markdown 补齐表格行与点数拆解。
- `pob2 regex waystone` 静默忽略 `--target`；`skill/SKILL.md` 补充 5–8 条命令的收敛预算与红字门禁。

### English

- Hardened weak-network installs: `--mirror` probes `raw.githubusercontent.com` directly first; `.staging` resumes by SHA-1 with atomic finalize; HTTP 429/503 honours `Retry-After` and steps concurrency down (12→4→2, override with `POB2_DOWNLOAD_CONCURRENCY`); large payloads use a 25s idle-read timeout, metadata 18s, and timeouts map to network error codes.
- Zero-GitHub GitCode path: `pob2-engine.zip` and `pob2-zh-pack.zip` ship with every `poe2-v*` release, covered by `SHA256SUMS.txt` and Ed25519 signatures; `pob2 bootstrap` / `pob2 update --source gitcode` (or `POB2_SOURCE=gitcode`) install and update without touching GitHub, failing closed on missing files or bad signatures.
- `pob2 ground --verify` exits 0 when no build is loaded and there are no conflicts (`needs_review=0`, `unprobed>0`) while reporting the unprobed count; the new `--strict` restores strict failure.
- The importer retries once on transient socket errors for GET only, never for writes.
- `pob2 items` Markdown gains an empty-slot summary; `pob2 tree` rank-wheels and inspect Markdown render table rows and point breakdowns.
- `pob2 regex waystone` silently ignores `--target`; `skill/SKILL.md` gained a 5–8 command triage budget and red-text gate discipline.

## v0.1.2

<!-- announce -->

### 中文

好的朋友们，这里是@流放降临-某雷，终于是把P4A2掏出来给大家了，这几天真是头疼得不行，最后总算是赶着点把它交到你们的手上
但目前这个版本可能会存在大量的问题，目前已知的：token消耗仍然比较高、pob的核心还没有完全优化好
如果你在使用中发现了任何问题，可以随时向我的b站私信或者是QQ/DC群里@mambot，严重bug出现的话bot会立刻处理，大部分情况下我在都会秒回
功能特性就不展开讲了，太多了实在，请看主页视频介绍，祝大家1.0开荒愉快，好好享受游戏！

- 新增 `pob2 update --check --cli`：不重装也能查到远端最新版本（读 bucket/pob2.json 渠道，不碰 /releases/latest）。
- 补齐 PoE2 三处 Lua 桥接接口（派生缓存清理、direct_calc、天赋树拓扑），并加固红字探针与 HTTP 桥。
- 修复 13 项实测缺陷：instill rank 净收益与 EHP 代价、summary/diagnose 的偏斜/闪避与防御摘要、锁死符文插槽跳过、tree prune 孤岛根、升华红字误报等。
- 默认 `--json` 大幅瘦身（config −99%、items −58%、summary −57%），新增 `--full` 回看完整输出；冷启动 `pob2 load` 并行预热更快。

### English

Hi everyone, this is @流放降临-某雷 — P4A2 is finally out and in your hands. These past few days were rough, but we got it delivered in the nick of time.
This build may still have plenty of rough edges. The ones we already know about: token usage is still on the high side, and the PoB core is not fully optimized yet.
If you run into any problem, DM me on Bilibili any time, or ping @mambot in the QQ/DC group — the bot deals with serious bugs right away, and I usually answer within seconds when I am around.
I will not walk through the feature list here, there is simply too much of it — see the video on the homepage. Happy 1.0 league start, and enjoy the game!

- New `pob2 update --check --cli`: check the latest published version without reinstalling (reads the bucket/pob2.json channel, never /releases/latest).
- Filled in three PoE2 Lua bridge interfaces (derived-cache clearing, direct_calc, tree topology) and hardened the red-text probe and HTTP bridge.
- Fixed 13 field-reported defects: instill rank net gain vs. EHP cost, deflection/evade and defense summary lines in summary/diagnose, socket-bound rune slots, tree prune island roots, ascendancy red-text false positives, and more.
- Much smaller default `--json` payloads (config −99%, items −58%, summary −57%) with a new `--full` for complete output; faster cold start via parallel `pob2 load` prewarm.

## v0.1.0

<!-- announce -->

### 中文

好的朋友们，这里是@流放降临-某雷，终于是把P4A2掏出来给大家了，这几天真是头疼得不行，最后总算是赶着点把它交到你们的手上
但目前这个版本可能会存在大量的问题，目前已知的：token消耗仍然比较高、pob的核心还没有完全优化好
如果你在使用中发现了任何问题，可以随时向我的b站私信或者是QQ/DC群里@mambot，严重bug出现的话bot会立刻处理，大部分情况下我在都会秒回
功能特性就不展开讲了，太多了实在，请看主页视频介绍，祝大家1.0开荒愉快，好好享受游戏！

### English

Hi everyone, this is @流放降临-某雷 — P4A2 is finally out and in your hands. These past few days were rough, but we got it delivered in the nick of time.
This build may still have plenty of rough edges. The ones we already know about: token usage is still on the high side, and the PoB core is not fully optimized yet.
If you run into any problem, DM me on Bilibili any time, or ping @mambot in the QQ/DC group — the bot deals with serious bugs right away, and I usually answer within seconds when I am around.
I will not walk through the feature list here, there is simply too much of it — see the video on the homepage. Happy 1.0 league start, and enjoy the game!
