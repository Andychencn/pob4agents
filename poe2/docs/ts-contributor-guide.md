# PoE2 TypeScript Monorepo 贡献指南（`p4a2dev`）

本指南面向加入 `p4a2dev` 分支的协作者。切到该分支后，1 分钟即可跑通全套本地门禁，按 Wave 认领单个包并行开发，无需碰其他人的目录。

> [!IMPORTANT]
> **先看三条不可跨越的边界**：
> 1. `p4a2dev` 是 PoE2 TypeScript Monorepo 集成分支，Phase 2 正式切换前不动 `main`。
> 2. PoE2 运行时 Lua 与静态数据只有一份物理真源：`poe2/assets/{lua,data}/`（禁止复制、禁止建 symlink）。
> 3. 任何 `GPL-3.0-only` 代码（PoE2 Python 与 TS）**严禁**回拷到 `poe1/cli/`（PoE1，`GPL-3.0-or-later`）。

---

## 1. 30 秒跑通本地环境

前置依赖：

- **Node.js `>= 26`**（LTS，推荐最新 26.x；CI 在 Linux 与 Windows 上使用 Node 26）
- **`pnpm@12.16.1`**（由 `poe2/package.json` 的 `packageManager` 锁定，依赖版本统一由 `pnpm-workspace.yaml` 的 `catalog:` 管理）
- **Python `3.11+` 与 `uv`**（仅运行 Python Oracle 校验或 Golden Parity 对拍时需要）

在仓库根目录执行（TS 工作区根为 `poe2/`，下文 `packages/`、`apps/`、`tools/` 均相对于它）：

```bash
git checkout p4a2dev
cd poe2
pnpm install --frozen-lockfile
pnpm lint && pnpm arch-lint && pnpm typecheck && pnpm test
```

四条命令全部退出 `0`，即代表 TypeScript 工作区、架构门禁与全量离线单测就绪。

---

## 2. 分支与三轨边界

仓库采用多语言 Monorepo 布局，三条轨道物理隔离、协议分明：

| 轨道 | 路径 | 开源协议 | 当前角色 |
| :--- | :--- | :--- | :--- |
| **PoE1 CLI (`pob`)** | `poe1/cli/` | `GPL-3.0-or-later` | 线上正式版，仅支持 PoE1；严禁削弱 PoE2 护栏 |
| **PoE2 Python Oracle (`pob2`)** | `poe2/oracle/` | `GPL-3.0-only` | PoE2 `0.5.5+` 现行实现；Phase 1 期间作为行为真值基准与 Asset SSOT |
| **PoE2 TS Monorepo (`@pob4agents/*`)** | `poe2/packages/`、`poe2/apps/cli/`、`poe2/tools/` | `GPL-3.0-only` | 新一代 TypeScript 核心库、Daemon 与 CLI，在 `p4a2dev` 上分波演进 |

**单运行时分发原则**：终端用户安装包绝不混装 Python 与 Node.js 两套运行时。Python Oracle 仅在开发、CI 与黑盒对拍阶段并行存在；Phase 2 切换完成后，用户侧只分发单一运行时产物（Node SEA / 独立便携包）。

---

## 3. 目录树与 8 包分层 DAG（L0 -> L2）

```text
.
├── poe1/                           # PoE1 (GPL-3.0-or-later)，与 PoE2 零耦合
└── poe2/                           # PoE2 (GPL-3.0-only)；pnpm 工作区根
    ├── assets/{lua,data}           # 运行时资产单一真源 (Asset SSOT)，两条实现共用
    ├── oracle/                     # PoE2 Python Oracle
    ├── skill/                      # PoE2 Agent Skill 真源
    ├── packages/                   # 8 个 @pob4agents/* 内部包 (L0 -> L2)
    │   ├── schema/                 # L0 · Pure Isomorphic
    │   ├── core/                   # L0 · Pure Isomorphic
    │   ├── craft/                  # L1 · Pure Isomorphic
    │   ├── solvers/                # L1 · Pure Isomorphic
    │   ├── lua-bridge/             # L1 · Node-only (唯一允许 koffi)
    │   ├── updater/                # L1 · Node-only
    │   ├── importers/              # L2 · Node-only (含 /pure 纯子路径)
    │   └── analyzer/               # L2 · Engine-backed (0 koffi)
    ├── apps/
    │   └── cli/                    # L3+L4 · CLI、常驻 Daemon、Worker 池、SEA 打包
    └── tools/
        ├── arch-lint/              # Babel TS AST + manifest 架构门禁
        ├── data-pipeline/          # Trade2 三服元数据快照与 1.0 漂移检测
        └── golden-parity/          # CONTRACT.md 与 Python Oracle vs TS CLI 对拍
```

> 仓库刻意不创建空壳 `poe2/apps/web/`、`apps/extension/` 或 `shared/` 目录；等真实消费方落地或 Phase 2 资产迁移时再建立。

### 分层依赖图

```mermaid
flowchart TD
  schema["L0: schema (Pure)"]
  core["L0: core (Pure)"]
  craft["L1: craft (Pure)"]
  solvers["L1: solvers (Pure)"]
  bridge["L1: lua-bridge (koffi owner)"]
  updater["L1: updater (Node)"]
  importers["L2: importers (Node + /pure)"]
  analyzer["L2: analyzer (Engine-backed)"]
  cli["L3+L4: poe2/apps/cli"]

  core --> schema
  craft --> schema
  craft --> core
  solvers --> schema
  solvers --> core
  bridge --> schema
  bridge --> core
  updater --> schema
  updater --> core
  updater --> bridge
  importers --> schema
  importers --> core
  importers --> bridge
  importers --> updater
  analyzer --> schema
  analyzer --> core
  analyzer --> craft
  analyzer --> solvers
  analyzer --> bridge
  analyzer --> importers
  cli --> analyzer
  cli --> importers
  cli --> updater
  cli --> bridge
  cli --> solvers
  cli --> craft
  cli --> core
  cli --> schema
```

### 包清单与允许依赖白名单

依赖方向只能从高层指向低层，且严格受 `tools/arch-lint` 的 `dag` 规则白名单约束（同时检查 `package.json` 与 TS AST 导入）：

| 包名 | 层级 | 允许的内部依赖 | 运行时纯度约束 | 核心职责 |
| :--- | :--- | :--- | :--- | :--- |
| `@pob4agents/schema` | L0 | 无（外部仅 `zod` v4） | **Pure Isomorphic**（0 `node:*`、0 `koffi`） | DTO、统一 JSON 信封、错误码、指纹与 JSON Schema 导出 |
| `@pob4agents/core` | L0 | `schema` | **Pure Isomorphic**（0 `node:*`、0 `koffi`） | `AppError`、退出码、`BridgeTransport` 抽象接口、`--fields` 投影与 Result 原语 |
| `@pob4agents/craft` | L1 | `schema`, `core` | **Pure Isomorphic**（0 `node:*`、0 `koffi`） | PoE2 `0.5.5+` 做装词缀解析、合法性校验、单步概率与 MDP 路线求解 |
| `@pob4agents/solvers` | L1 | `schema`, `core` | **Pure Isomorphic**（0 `node:*`、0 `koffi`） | 抗性补满留余量、精魂背包、碑牌规划/查价、涂灌/符文与 `<=50` 字符三服正则压缩 |
| `@pob4agents/lua-bridge` | L1 | `schema`, `core` | **Node-only（全仓唯一 `koffi` 宿主）** | `koffi` 加载 `lua51.dll`、`win_lua_host`、`win_spawn`、SSOT `asset_locator` 与桥接通信 |
| `@pob4agents/updater` | L1 | `schema`, `core`, `lua-bridge` | Node-only（0 `koffi`） | 引擎引导（`bootstrap`）、SHA-1 增量更新、Ed25519 签名校验与热重载锁 |
| `@pob4agents/importers` | L2 | `schema`, `core`, `lua-bridge`, `updater` | Node-only（提供 `./pure` 纯解析子路径） | 分享码/XML/pobb.in/poe2db/poe.ninja/WeGame 免密分享链接导入与本地知识库 |
| `@pob4agents/analyzer` | L2 | `schema`, `core`, `craft`, `solvers`, `lua-bridge`, `importers` | Engine-backed（0 `koffi`） | 构筑摘要、脱水审计、双构筑对比与 CoW 事务试改编排 |
| `@pob4agents/pob2-cli` | L3+L4 | 任意 `@pob4agents/*`（禁止 `tools/*`） | Node-only（0 `koffi` 直引[^1]） | CLI 入口、常驻 Daemon、`cpu_pool` 工作线程池、Markdown/JSON 格式化与 SEA 打包 |
| `@pob4agents/arch-lint` | Tool | 无 | Node-only | Babel TS AST（`@babel/parser`）+ manifest 架构门禁 |
| `@pob4agents/data-pipeline` | Tool | 无 | Node-only | Trade2 三服公开元数据快照抓取、SHA-256 结构指纹与 `1.0` 漂移检测 |
| `@pob4agents/golden-parity` | Tool | 无 | Node-only | 冻结契约 `CONTRACT.md`、工作负载规格与 Python Oracle vs TS CLI 黑盒对拍 |

> [!TIP]
> 4 个 Pure Isomorphic 包（`schema`、`core`、`craft`、`solvers`）在 `tsconfig.json` 中显式锁定 `"types": []`，确保源码 `src/` 零 Node 依赖、未来可直接复用到浏览器或扩展端；仅 `test/`（通过 `tsconfig.test.json`）允许使用 `node:test` 与 `node:assert/strict`。

---

## 4. PoE2 资产单一真源规则（Asset SSOT）

Phase 0 与 Phase 1 期间，PoE2 的运行时 Lua 脚本与静态数据统一存放在：

```text
poe2/assets/lua/    # headless_runner.lua 等桥接脚本
poe2/assets/data/   # mechanics_facts.json, modsview_weights.json.gz 等
```

TS 侧严禁手写相对路径硬拼，统一调用 `@pob4agents/lua-bridge` 导出的 `locatePoe2Assets()`，解析优先级如下：

1. **显式调用参数**：`options.assetsDir` 或成对传入 `options.luaDir` + `options.dataDir`。
2. **环境变量**：`POB2_ASSETS_DIR`（包含 `lua/` 与 `data/` 子目录）。`POB2_DATA_DIR` 与 Python 版一致，指引擎 `Data/` 目录，不参与资产定位。
3. **仓库自动发现**：从 `startDir` / 模块所在目录向上查找 `poe2/assets/lua/headless_runner.lua`。

> [!WARNING]
> - **禁止 symlink**：Windows 非管理员环境与打包链路对符号链接脆弱，`tools/arch-lint` 直接拒绝任何 symlink。
> - **禁止重复拷贝**：禁止把 `.lua` 或 PoE2 静态数据包复制到 `packages/`、`apps/`、`tools/`（`tools/data-pipeline/fixtures/` 与 `tools/golden-parity/fixtures/` 中的轻量对拍测试夹具除外）。
> - Phase 2 正式切换时，统一用 `git mv` 将该目录一次性迁至 `shared/poe2/`，届时只需更新 `asset_locator.ts` 的默认相对路径常量。

### 更新说明（`<!-- announce -->`）与首启水位契约

- **默认静默、显式播报**：`data/CHANGELOG.md` 中各版本区块默认静默（`announced: false`）；仅当版本区块内包含独立一行 `<!-- announce -->` 注释标记时，才会在升级后的首次非 JSON 命令末尾播报一次。
- **水位文件与运行目录**：CLI 在运行目录（`POB2_RUNTIME_DIR`，其次 `<POB2_HOME>/.runtime`，默认 Windows `%LOCALAPPDATA%/pob4agents2`（无 `LOCALAPPDATA` 时为 `~/.pob4agents2`）、POSIX `${XDG_DATA_HOME:-~/.local/share}/pob4agents2`）维护 `changelog_seen.txt`；全新安装首启静默写入当前版本，同版本快路径不读 `CHANGELOG.md`，跨版本升级仅筛选 `(seen, current]` 中带 `<!-- announce -->` 的条目。
- **静默与机读隔离**：设置 `POB2_NO_CHANGELOG_NOTICE=1`（或 `true` / `yes`）可关闭启动播报；`--json`、`--quiet`/`-q`、`changelog`、`--help`、`--version`、`_lua-host`、`_daemon`、`serve`、`stop` 及非零退出命令既不输出播报，也不推进水位。

### Trade2 一口价（`securable`）、三服 `POB2_*` 鉴权与 `auth_guard.ts` 退场边界（W1D / W1E 必读）

> 契约规范真源见 [`tools/golden-parity/CONTRACT.md`](../tools/golden-parity/CONTRACT.md) 第 1 节与第 4.4 节；因 GGG 暂停新 OAuth 应用审批，`#32` 国际服 OAuth 角色导入已暂停（改用 `poe.ninja` 链接 / 分享码 / WeGame 免密链接，本地 PoB2 `Builds/*.xml` 零鉴权扫描不受影响）。

1. **永久封死 In-Person 私聊（`securable` 硬锁）**：所有 Trade2 查询、L0 短链、L1 搜索、`trade recommend`、估价、特殊珠宝与碑牌查询必须锁死 `query.status.option = "securable"`（`@pob4agents/schema` 用 Zod `z.literal("securable")` 双保险）；严禁暴露 `--status` 开关或回退到 `available`/`online`/`onlineleague`/`any`。
2. **统一 `POB2_*` 三服鉴权与宿主白名单（严禁旧名 `POE2_CN_POESESSID`）**：
   - **国际/台服（临时可撤过渡层，待 GGG 官方替代方案获批后即撤除）**：`POB2_POESESSID`（兼容 `POB2_POE_COOKIE`）或权限受限的本机私密配置；宿主白名单硬锁 `www.pathofexile.com`（`intl`）/ `pathofexile.tw`（`tw`）。
   - **国服（长期分层支持）**：`POB2_CN_POESESSID` 或受限本机私密配置；宿主白名单硬锁 `poe.game.qq.com`（`cn`；离线单测仅允许回环 `POB2_CN_TRADE_BASE_URL = http://127.0.0.1:<port>`，非回环硬拒绝）。
3. **三层无感降级与双轨 L1 复杂度预算**：
   - **Authenticated L1**（有效本机 Cookie）：允许 `weight` 组，复杂度预算 `<= 160`。
   - **Guest L1**（国际/台服无 Cookie 默认）：仅 `count` 组，复杂度预算 `<= 45`（零 `weight` 组）+ 本地 24 维重排 + 附完整 L0 短链。
   - **L0 短链**（国服无 Cookie 默认，或鉴权/限流/离线回退）：`0` 次 Search API 请求，硬锁 `securable`。
   - **无感降级不崩溃**：国际/台服缺 Cookie 或遇 `HTTP 401`/`403` 或 `code === 2` 含 `"logging in"` → 降级 Guest L1 / L0 短链（`degradedReason: "intl_session_expired"`）；国服缺 Cookie 或遇 `HTTP 401`/`403` / `error.code === 8` → 降级 L0 短链（`degradedReason: "cn_session_expired"`）。
4. **安全生命周期不变量**：
   - CLI 参数解析器严禁提供 `--cookie` / `--poesessid` 命令行选项。
   - 读入内存后立即清除进程环境变量（`delete process.env.POB2_POESESSID`、`POB2_POE_COOKIE`、`POB2_CN_POESESSID`，对齐 Python `drop_session_env()`），防止子进程 LuaJIT 或后台 Daemon 继承。
   - 日志、异常与 JSON 序列化器必须正则脱敏（`POESESSID=[A-Za-z0-9]+` -> `POESESSID=<REDACTED>`），零明文泄露。
5. **可插拔单文件退场边界（`auth_guard.ts`）**：
   - 全部 Cookie 读取、按服宿主白名单校验、环境变量清理与 Header 注入**必须唯一收口**在 `@pob4agents/importers/src/trade/live/auth_guard.ts`（`Trade2AuthProvider` 抽象接口）内。
   - 上层（`trade2_client`、`single_pricer`、`poe2/apps/cli` 等）严禁直接读取 `POB2_POESESSID`，仅感知 `authTier: "auth" | "guest" | "none"`，确保未来撤除国际服临时 `POB2_POESESSID` 仅改单文件、零波及查询构造/限流/估值。

### 防 Agent 烧爆 Token 契约（`#TG-TS1 ~ #TG-TS5` · 相对冻结 Python Oracle 的主动收紧）

> 详细规范与对拍豁免规则见 [`tools/golden-parity/CONTRACT.md`](../tools/golden-parity/CONTRACT.md) 第 7 节。`poe2/oracle` 在 Phase 1 维持冻结基线，以下 5 项属于 TS 轨道**主动收紧升级（Intentional Tightening vs Frozen Python Oracle）**，对拍时通过 `CompareOptions.intentionalTightening` 显式校验，避免触发伪回归。

1. **`#TG-TS1` 输入防爆闸与独占 `--clipboard`**：
   - `@pob4agents/core` 导出 `checkInlineInputGuard(raw)`：对非 `@file`、非 `http(s)://`、非 `-`、非已存在本地路径且长度 `> 4,096` 字符的裸内联参数立刻 `exit 1`（`POE2-INPUT-TOO-LARGE`），**零原文回显**。
   - 跨平台 `--clipboard` **必须严格锁在 `poe2/apps/cli`**（零 `.node` 原生依赖、Windows 复用 `CREATE_NO_WINDOW`、macOS/Linux 区分空剪贴板与沙箱无权限、内存预检合法输入、报错与日志**零剪贴板原文回显**），严禁放入前 4 个 Pure Isomorphic 包。
2. **`#TG-TS2` 沙箱权限逃生 + `bootstrap` 5s 预检 + 防畸形端口脱敏**：
   - 捕获默认用户数据目录写入 `EACCES`/`EPERM`/`WinError 5`，返回 `POE2-RUNTIME-DIR-PERMISSION` 并引导 `POB2_RUNTIME_DIR=<workspace-writable-dir>`。
   - `pob2 bootstrap` 在拉取 manifest 前执行 `<= 5s` 连通性预检，失败返回 `POE2-BOOTSTRAP-PRECHECK-FAILED`，引导 `POB2_PROXY` / `POB2_SOURCE=gitcode` / `POB2_GITHUB_MIRROR` / `--from-dir`，并明文禁止 Agent 自写下载器或伪造 SHA-1。
   - `@pob4agents/core` 导出 `redactSecrets(text)` / `redactUrlCredentials(text)`：统一用 `try/catch` + 正则（`://[^/@\s]+@` -> `://***@`、`POESESSID=[A-Za-z0-9]+` -> `POESESSID=<REDACTED>`），**严禁裸调 `new URL()`**，防止 `:notaport` / `:99999` 等畸形端口抛 `TypeError`。
3. **`#TG-TS3` 静默空操作全面 Fail-Fast**：
   - `what-if` 空 `ops`、空 `variants`、0 匹配词缀编辑及 `set_skill_weapon_set` 等 `noOp: true` 场景在 TS 侧统一 fail-fast `exit 1`（`POE2-NO-OP`），保留合法 baseline 读取 `exit 0`。
4. **`#TG-TS4` 高水位输出安全阀与重复输出折叠**：
   - `@pob4agents/core` 导出 `applyTextOutputValve` / `createOutputValveTracker`：文本模式单次 `>= 48,000` Unicode 码点引导 `--fields`/`--section`/`--slot`；同一 `(rev, commandKey)` 第 3 次产出 `> 8,000` 码点自动折叠。
   - **三条红线**：严格按 Unicode 码点计数（不截断 UTF-8 字节或代理对）；**绝不改坏 `--json`**；**绝不向磁盘或 `%LOCALAPPDATA%` 写溢出文件**。
5. **`#TG-TS5` Phase 2 内置 Skill 打包与 `pob2 setup`**：
   - Phase 2 由 `poe2/apps/cli/scripts/build-sea.mjs` 打包仓根 `poe2/skill/`（`SKILL.md` + `references/*.md`），受 `tools/arch-lint` `asset-ssot` 校验（Phase 1 零误报），并由 `pob2 setup` 一键离线部署至 `.claude`、`.agents`、`.dsh` 三处的 `skills/pob2`（工作区、主目录或 `--all` 两处）。

### 三语夹具实测 6 项避坑契约（`#34-B1 ~ #34-B6`）

> 对应真源规范见 [`tools/golden-parity/CONTRACT.md`](../tools/golden-parity/CONTRACT.md) 第 8 节，TS 各波次必须原生避坑，严禁照搬现网 Python 缺陷：

| 编号 | 级别 | 归属包 / 工具 | 必守契约 |
| :---: | :---: | :--- | :--- |
| **`#34-B1`** | P1 | `@pob4agents/craft`, `golden-parity` | 简体中文剪贴板词缀必须抽取数值并匹配真实档位区间（`44% / 97% / 174%` 必须落不同 `displayTier`/`modId`，禁止一律塌缩到 T1）。 |
| **`#34-B2`** | P1 | `@pob4agents/core`, `@pob4agents/craft` | 剪贴板归一化前置剥离腾讯国服与台服局部修饰前缀（`该装备的` / `此物品的` / `此装备的` / `該裝備的` / `此裝備的`），杜绝真文本落入 `Unresolved_0`。 |
| **`#34-B3`** | P2 | `@pob4agents/core`, `@pob4agents/craft`, `@pob4agents/schema` | 历史 `0.1` 废弃基底前缀（`Expert` / `Advanced`，如 `Expert Hexer's Robe`）必须产出结构化 `stale-base` 告警（`data base` 给出 core `staleBaseWarning`（`POE2-STALE-BASE`）并把其文本写入 `warnings`，`craft inspect`、`craft next`、`craft odds` 与 `craft plan` 给出 `STALE_BASE_PREFIX`，后两者仅在基底过时时输出），禁止静默映射 `baseSlug`。 |
| **`#34-B4`** | P2 | `@pob4agents/lua-bridge`, `@pob4agents/analyzer`, `golden-parity` | `what-if config --level` 等 CoW 快照事务回滚后须零状态漂移（隔离 `Tribute` 类派生 stat）；若触发重导兜底须如实透传 `restoreFallback`。 |
| **`#34-B5`** | P2 | `@pob4agents/craft`, `@pob4agents/solvers`, `@pob4agents/schema` | 在 `#25`/`#24` 正式实装前，碑牌/圣物显式声明未建模边界（支持词缀池解析、不编造充能/3 合 1 合成），且严禁把市集筛选写死 `uses >= 10` 漏掉 4 个单次满充暗金。 |
| **`#34-B6`** | P1 | `@pob4agents/craft`, `@pob4agents/importers`, `data-pipeline` | 基底目录原生并入 8 类碑牌 + 圣物三服官译并按 `realm` 切换（INTL `Tablet` / TW `碑牌` / CN `石板`，如 `驱灵仪式石板` -> `Ritual Tablet`），杜绝误报 `POE2-UNKNOWN-BASE`。 |

---

## 5. 日常开发命令速查

### TypeScript 工作区命令（根目录 `package.json`）

| 命令 | 实际执行内容 | 什么时候跑 |
| :--- | :--- | :--- |
| `pnpm install` | 安装依赖并更新 `pnpm-lock.yaml`（CI 用 `--frozen-lockfile`） | 首次拉取或改依赖后 |
| `pnpm lint` | `biome check .`（检查格式、导入排序、lint） | 每次提交前 |
| `pnpm format` | `biome format --write .`（自动格式化） | 排版不齐时 |
| `pnpm arch-lint` | `tsc -b tools/arch-lint && pnpm --filter @pob4agents/arch-lint run arch-lint` | 改包依赖、新增文件或提交前 |
| `pnpm typecheck` | `tsc -b`（全工作区复合类型检查与编译） | 改类型签名或提交前 |
| `pnpm build` | `tsc -b`（输出各包 `dist/` 与声明文件） | 需要本地运行产物时 |
| `pnpm test` | `tsc -b && pnpm -r --if-present test`（基于 `node --test`） | 每次改动后 |
| `pnpm data-pipeline` | `tsc -b tools/data-pipeline && pnpm --filter @pob4agents/data-pipeline run check-drift` | 检查 Trade2 元数据快照与 `1.0` 漂移检测 |
| `pnpm golden-parity` | `tsc -b tools/golden-parity && pnpm --filter @pob4agents/golden-parity run parity`（默认 `--suite fixtures`；加 `parity:smoke` / `parity:all` 跑 Oracle 对拍） | 跑契约夹具校验或对拍 Python Oracle |

单包快速迭代与 SEA 打包：

```bash
# 只构建并测试单个包
pnpm --filter @pob4agents/craft run build && pnpm --filter @pob4agents/craft test

# 校验 Trade2 模拟漂移（预期检出漂移并退出 0）
node tools/data-pipeline/dist/src/check_drift.js \
  --baseline tools/data-pipeline/fixtures/trade2_meta \
  --candidate tools/data-pipeline/fixtures/trade2_meta/drifted_1_0 \
  --expect-drift

# 本地运行 poe2/apps/cli 冒烟
pnpm --filter @pob4agents/pob2-cli run start -- --version --json

# 构建单文件可执行包（Node SEA）
pnpm --filter @pob4agents/pob2-cli run build:sea
```

### Python Oracle 对照与校验命令

修改涉及跨轨边界或需要跑 Golden Parity 时，用以下离线门禁验证 `poe2/oracle`：

```bash
uv sync --project poe2/oracle --extra dev
python poe2/oracle/scripts/check.py --fast
python poe2/oracle/scripts/check.py --typecheck
POB2_OFFLINE=1 uv run --project poe2/oracle pytest -q
```

---

## 6. 硬门禁与代码质量红线

`.github/workflows/ci-ts.yml`（Node 26）在 Ubuntu 上运行一次 `pnpm lint`、`pnpm arch-lint`、`pnpm typecheck`、`pnpm data-pipeline`，在 Ubuntu、Windows 与 macOS 上运行 `pnpm test`、SEA 构建与 `pob2 --version` 冒烟，在 Ubuntu 与 Windows 上运行 golden-parity。本地提交前必须全绿。

### 三道工具门禁规格

1. **Biome（`biome.json`，`pnpm lint`）**：
   - 2 空格缩进、100 字符行宽、LF 换行；自动整理 imports。
   - 强制 `useNodejsImportProtocol`（所有 Node 内置模块必须写 `node:fs`、`node:path` 等带前缀导入）与 `noExplicitAny`、`useConst`。
2. **TypeScript 严格模式（`tsconfig.base.json`，`pnpm typecheck`）**：
   - 启用 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noImplicitOverride`、`noFallthroughCasesInSwitch`、`verbatimModuleSyntax`、`composite`。
   - 模块解析为 `NodeNext`，所有相对路径 ESM 导入必须带 `.js` 后缀（例如 `import { foo } from "./foo.js";`）。
3. **架构与红线 AST 门禁（`tools/arch-lint`，`pnpm arch-lint`）**：

| 规则 ID | 强制约束 | 常见违规与正确写法 |
| :--- | :--- | :--- |
| `dag` | 严格遵守第 3 节包依赖白名单，禁止循环依赖与越界相对路径导入 | 跨包一律走 `@pob4agents/*` workspace 依赖，不写 `../../other-pkg/` |
| `isomorphic` | `packages/{schema,core,craft,solvers}` 的 `src/` 禁用一切 `node:*`、裸 Node 内置模块、`koffi`、剪贴板包及 `process`/`Buffer`/`__dirname`/`__filename`/`navigator.clipboard` 全局对象（仅 `test/` 允许测试与夹具读取内置模块） | I/O 与剪贴板逻辑放到 `poe2/apps/cli` / Node-only 包或通过接口注入 |
| `koffi-owner` | 全仓仅 `packages/lua-bridge` 可声明或导入 `koffi` | 其他包一律通过 `@pob4agents/lua-bridge` 的抽象接口调用 |
| `type-safety` | `0` 显式 `any`、`0` `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`、`0` `as <Type>` / `<Type>expr` 类型断言 | 只允许 `as const`；外部数据一律用 Zod 校验或手写类型守卫收窄 |
| `code-budget` | 源码 `.ts/.mts/.mjs` `<= 650L` 且 `<= 24,000B`；测试 `<= 1,000L` 且 `<= 38,000B`；单函数 `<= 200L` | 临近上限前按职责拆模块；禁止添加绕过检查的忽略注释 |
| `asset-ssot` | `packages/`、`apps/`、`tools/` 内禁止 symlink、`.lua` 文件、重复 PoE2 静态数据包及重复 `SKILL.md`；Phase 2 启用 SEA 资产清单时同步核验仓根 `poe2/skill/**` | 运行时资产一律调用 `locatePoe2Assets()` 读取 SSOT，Skill 真源仅留仓根 `poe2/skill/` |
| `no-local-paths` | 禁止出现本机绝对路径（Windows 盘符路径或 POSIX 用户主目录路径） | 一律用环境变量、`path.resolve` 或 `os.tmpdir()` |

---

## 7. Phase 1 五波推进路线（W1A -> W1E）与认领方式

Phase 0 已经把 8 个包骨架、`poe2/apps/cli` 基础入口、Class-A 核心原语（`koffi_loader`、`win_lua_host`、`win_spawn`、`asset_locator`、`cpu_pool`、`build-sea.mjs`）和三大工程工具全部落地并跑绿。

Phase 1 按 **5 个清晰波次**把业务逻辑逐包填实。认领原则：**按包独占文件所有权**，W1B 与 W1C 可完全并行，避免多人改同一文件：

| 波次 | 目标包 / 应用 | 交付清单（填实范围） | 前置依赖 |
| :--- | :--- | :--- | :--- |
| **W1A** | `@pob4agents/schema`<br>`@pob4agents/core` | 补全全量命令输入/输出 Zod v4 Schema 与 JSON Schema 导出；完善错误码体系、大小写不敏感 `--section`/`--fields` 严格投影、凭证脱敏与 PoE1/PoE2 跨游戏护栏原语 | 无（Pure Isomorphic，可最先独立落地） |
| **W1B** | `@pob4agents/lua-bridge`<br>`@pob4agents/updater` | 补齐 NDJSON 桥接客户端、槽位互斥锁、超时/崩溃自愈、CoW 快照 RPC、POSIX 定制 LuaJIT 启动；实现 `bootstrap`、SHA-1 增量更新、Ed25519 签名验证与热重载锁 | W1A |
| **W1C** | `@pob4agents/craft`<br>`@pob4agents/solvers` | 补齐 PoE2 `0.5.5+` 做装词缀解析、`Crafted`/`Desecrated` 合法性、单步概率与 MDP 路线求解；实现 5 阶段 `fix-gaps`（抗性补满留余量，绝不三抗配平）、精魂背包、碑牌 `plan`/`inspect`（三层防 `1.0` 漂移）、涂灌/符文与 `<=50` 字符三服正则压缩 | W1A（可与 W1B 完全并行） |
| **W1D** | `@pob4agents/importers`<br>`@pob4agents/analyzer` | 补齐分享码/XML/pobb.in/poe2db/poe.ninja/WeGame 免密分享链接导入（`#32` 国际服 OAuth 角色导入因 GGG 暂停审批已暂缓）、Trade2 三服 `POB2_*` 鉴权收口（`src/trade/live/auth_guard.ts` 单文件退场边界 + `securable` 硬锁 + 三层降级）、`<15ms` 离线 `ground` 索引与 `/pure` 纯解析子路径；实现 `summary`、`diagnose`、4 维脱水 `audit`、5 维 `compare`、结构 `diff` 与 CoW `what-if` 事务编排 | W1B + W1C |
| **W1E** | `poe2/apps/cli` | 接入全部 CLI 子命令（对齐 CLI 契约，含统一 JSON 错误信封与 `--fields` 投影）、常驻 `127.0.0.1` HTTP/JSON Daemon（`X-PoB2-Token`）、`cpu_pool` 重算调度、中英文 Markdown/JSON 双模渲染与跨平台 SEA 打包冒烟 | W1D |

---

## 8. Golden Parity 黑盒对拍与 Phase 2 切换门槛

Phase 1 的验收不靠主观自评，而靠 `tools/golden-parity` 以 `poe2/oracle` 作为黑盒真值 Oracle，对 `poe2/apps/cli` 逐项对拍。完整字段、错误码与算法不变量定义在 [`tools/golden-parity/CONTRACT.md`](../tools/golden-parity/CONTRACT.md) 与 [`tools/golden-parity/WORKLOAD_SPEC.md`](../tools/golden-parity/WORKLOAD_SPEC.md)。

<details>
<summary>展开查看 4 组必过对拍门禁（Gate 1–3 + Workloads S1–S4）</summary>

1. **Gate 1（Windows `lua51.dll` 宿主 + 隐藏常驻 Daemon + 核心诊断）**：
   - `_lua-host` 正确预加载 sibling CRT 并绑定 15 个 LuaJIT C 符号；`_daemon` 严禁使用 `DETACHED_PROCESS`（仅用 `CREATE_NO_WINDOW` + `SW_HIDE`）。
   - `load` 对 PoE1 `<PathOfBuilding>` XML 稳定返回退出码 `1` 与 `code: "POE2-CROSS-GAME-BLOCK"`。
   - 样例构筑的 `summary` / `diagnose` 数值误差 `<= 0.1%`，且抗性策略锁定为 `cap_plus_overcap_buffer_no_equalization`。
2. **Gate 2（三服碑牌 `tablet plan | inspect` + 防 `1.0` 漂移）**：
   - 覆盖 `intl` / `tw` / `cn` 三服元数据与跨服 `stat_id` 映射；4 个单次满充暗金自动锁定 `minUsesApplied = 1`。
   - 对 `drifted_1_0` 夹具触发零匹配熔断（`fallbackApplied: true`、非空 `driftWarnings`、绝不拼接未解析的假 `stat_id`）。
   - 国服 `--price` 遇 HTTP 401 自动降级 L0，日志、报错和 JSON 输出绝不泄露 `POB2_CN_POESESSID`。
3. **Gate 3（三服 `<=50` 字符正则压缩）**：
   - `tablet regex` 与 `regex waystone` 共享贪心集合覆盖与精确整数区间 `gteIntRegex(N)`，严格守住 `runeCount(regex) <= 50` 且零误杀 decoy 词条。
4. **Workloads S1–S4（确定性算力与混沌鲁棒性）**：
   - S1 Craft MDP、S2 Sekhema 圣物 2D 精确覆盖（45 件夹具池）、S3B 重负载 Daemon 并发与 S4 20 组 Chaos/Drift 畸形输入全部无崩溃通过。

</details>

**进入 Phase 2 正式切换的硬条件**：W1A–W1E 全部合入 `p4a2dev`，且 `pnpm lint`、`pnpm arch-lint`、`pnpm typecheck`、`pnpm test`、`pnpm data-pipeline`、`pnpm golden-parity` 以及 `poe2/oracle` 离线门禁全部 100% 通过后，才会执行资产 `git mv` 至 `shared/poe2/` 并向 `main` 切换。

[^1]: `poe2/apps/cli/scripts/build-sea.mjs` 仅在 esbuild 打包配置中声明 `external: ["koffi"]`，CLI 源码本身不直接依赖或导入 `koffi`。
