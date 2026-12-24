# dsh-session-consistency

> DSH（DeepSeek Harness）会话管理插件 — Web GUI 侧栏面板，用于检查三处会话存储的一致性、归档/恢复会话、备份后清理归档残留，以及工作区体检。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/SilverIodide42/dsh-session-consistency?color=blue)](https://github.com/SilverIodide42/dsh-session-consistency/releases/latest)
[![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](https://nodejs.org)

## 这是什么

DSH 把会话数据存在**三个地方**，任何一处不同步都会导致「历史会话打不开」或「归档聊天不显示」：

| 位置 | 内容 |
|---|---|
| `sessions/<workspace>/<id>/session.v4.jsonl.zstd` | 会话日志（多帧 zstd） |
| `storages/session_projcache/sessions/<id>.json` | 元数据缓存（标题、时间） |
| `storages/workspace.json` | 索引（workspace v3：工作区经 `defaultEnvironmentId` 指向 `environments` 表取目录；`sessionIds` 全部注册，`archivedSessionIds` 为 GUI 隐藏集） |

本插件在 DSH 侧栏提供一个面板，把你从「手动翻文件 + 猜哪个能删」里解放出来：

- **一眼看清**六个状态：`active` / `archived` / `tombstone` / `missing` / `orphan` / `subagent`
- **安全清理**：只清没有会话数据的残留（墓碑、陈旧索引、缺会话目录的归档），任何删除都先备份到 `backup/`
- **在线一致**：破坏性操作经运行中宿主的 `WorkspaceRegistry` / `SessionProjectionCache` 服务同步内存与磁盘，宿主后续写入不会把已删条目复活
- **保护子代理**：DSH 的 continuable 子代理记录本就不在侧栏索引中，单独显示为 `subagent`，不是孤儿、不参与任何清理，也不能在面板里归档/恢复/删除
- **归档管理**：走宿主官方 RPC，归档=侧栏隐藏、恢复=重新出现；数据完好的归档会话不会被批量清理误伤
- **全面体检 v2**：工作区（磁盘/重复文件/失效引用/备份/tmp/用量）+ DSH 会话与运行态专项检查；带等级/领域/关键词筛选、概览统计、修复建议，以及可粘贴给 AI 的结构化修复提示词

## 功能（面板两块）

| 标签/区块 | 功能 | API |
|---|---|---|
| 会话 · 统计条 | 总数 + 六状态（active / archived / tombstone / missing / orphan / subagent，带色点） | `GET /api/status` |
| 会话 · 统一会话列表 | 三维过滤（可见性 × 状态 × 文本搜索标题/ID）+ 行内归档/恢复 + 勾选；归档会话在同一列表内筛选 | — |
| 会话 · 批量操作 | 勾选后浮出批量条：归档 / 恢复 / 删除选中 / 清空选择 | `POST /api/archive`、`POST /api/delete` |
| 会话 · 清理 | 备份 + 清理残留：墓碑 / 陈旧索引 / 缺日志的归档（可勾选连真孤儿；子代理永不清）；可展开预览目标；恒先备份并通过宿主服务同步 | `GET /api/plan`、`POST /api/purge` |
| 体检 | 工作区健康分 + 磁盘/重复/引用/备份/tmp/用量 + DSH 会话/运行态专项；统一检查列表支持等级、领域、关键词筛选；缺失 `tools/workspace-doctor/lib` 时降级提示 | `GET /api/doctor` |
| 体检 · AI 修复提示词 | 把体检发现、会话专项、用量与修复建议整理成可直接粘贴给 AI 的提示词，一键复制 | `buildDoctorPrompt`（client 纯函数） |

### UI 与交互要点

- **信息密度优先**：统计条 + 单一会话列表（不再重复渲染两批勾选框）
- **零内联样式**：所有布局走 `dsm-sm_*` 类，配色取 `--dsw-alias-*` 令牌
- **静默刷新**：归档/删除后保留列表与滚动位置，仅顶部细进度条
- **快捷键**：`Ctrl/⌘+F` 聚焦搜索、`Esc` 清空
- **排序与空态**：最近 / 标题 / 体积三档；区分「确实没会话」与「筛选无结果」

## 安装 / 更新

### 方式一：下载预打包文件（推荐）

从 [Releases](https://github.com/SilverIodide42/dsh-session-consistency/releases/latest) 下载 `dsh-session-consistency-0.1.9.tgz`，解压到 DSH profile 的 `node_modules`：

```powershell
$dst = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-session-consistency"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
$tmp = Join-Path $env:TEMP ("dsh-consistency-" + [guid]::NewGuid())
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
tar -xzf dsh-session-consistency-0.1.9.tgz -C $tmp
Copy-Item "$tmp\package\*" $dst -Recurse -Force
```

### 方式二：从仓库直接装

```bash
dsh plugin --profile desktop add github:SilverIodide42/dsh-session-consistency
# 或固定版本：
pnpm add github:SilverIodide42/dsh-session-consistency#v0.1.9
```

### 方式三：从源码复制（开发调试）

```powershell
$dst = "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-session-consistency"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item index.js,client.js,cordis.patch.yml,package.json,icon.svg,README.md,LICENSE $dst -Force
```

### 首次安装的额外两步

1. profile `package.json` 的 `dependencies` 加 `"dsh-session-consistency": "file:./node_modules/dsh-session-consistency"`
2. profile `package.json` 的 `dsh.profile.bundles` 数组加 `"dsh-session-consistency"`

然后**重启 DSH**（宿主半生效）；仅更新 client 半时刷新页面即可。

> ⚠️ 不要在 profile 目录跑完整 `pnpm install` —— 会重建 `node_modules` 并把自引用的 `file:` 依赖掏空。用 `--lockfile-only` 或手动复制。

## HTTP API

宿主半身挂一条 prefix 路由 `/session-consistency/api`：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/session-consistency/api/status` | 全量会话 + 六状态摘要（只读；`summary.subagent` 为新增字段） |
| GET | `/session-consistency/api/plan` | 清理计划（dry-run，只读） |
| POST | `/session-consistency/api/purge` | `{}` → dry-run；`{apply:true, ids?:[]}` → 备份+经宿主清理；`ids` 可选，会与预览目标取交集，防止确认后新残留被顺带清理；若显式携带 `ids` 则必须是数组（字符串/null 等返回 400，不视为“未绑定”）；`{orphans:true}` 仅纳入真孤儿（`subagent` 永不清；宿主日志头扫描失败时拒绝含孤儿的清理） |
| GET | `/session-consistency/api/doctor` | 工作区体检（动态加载工作区 `tools/workspace-doctor/lib`；缺失时 500 + 面板降级提示） |
| GET | `/session-consistency/api/host` | 只读诊断：在线同步所需的 `workspaceRegistry`、`sessionProjectionCache.table`、live guard 是否可用及其形状；加 `?ids=a,b` 逐个报告该会话在宿主各层（live / header 索引 / 归档集 / 持久化列表）是否仍被知晓 |
| POST | `/session-consistency/api/archive` | `{ids:[], hide:true}` 归档 / `hide:false` 恢复，走宿主 `workspace/archiveSession` / `unarchiveSession` RPC；拒绝 `subagent` 与无日志数据的会话；归档要求当前在 `workspace.sessionIds`，恢复允许 `archivedSessionIds` 中日志完好但已不在 workspace accounting 的会话（DSH 删除工作区会保留 archived 集）；批量 ID 去重后上限 1000。成功的恢复或重新归档会撤销该会话的待延迟删除登记，并在返回的 `pendingCancelled` 中列出；即使恢复是在官方侧栏完成、随后经本面板重新归档也会撤销 |
| POST | `/session-consistency/api/delete` | 永久删除三处数据；默认 dry-run，`apply:true` 才执行，恒先备份并同步宿主；默认只删归档，未公开的 `includeUnhidden:true` 是显式强制旁路（仍拒绝子代理与运行中的会话，并拒绝扫描/服务预检不通过时执行）。归档目标仍处于 live 时默认返回 **409 `LIVE_SESSIONS`**（`error.details.ids` 列出占用 ID，不备份、不改动）；显式 `apply:true, deferLive:true` 时，cold 目标立即按原流程备份删除，live 归档目标写入待删队列，等下一次宿主启动、会话还是 cold 时自动删除（不能与 `includeUnhidden` 同用，未归档/子代理仍不会被登记） |

`purge`/`delete` 的 apply 结果含 `forgottenByHost`（本次从宿主内存 header 索引移除的会话数）、`stillKnownByHost`（宿主仍知晓的 ID 及途径，非空表示该会话在别处仍活跃，之后可能被重新归档）、`hostVerified`（宿主持久化列表复核是否完成；`false` 时 `hostVerificationError` 给出原因，不会把失败伪装成已确认遗忘）。

**永久删除与 live 运行时（0.1.7，2026-12-22）**：宿主在归档后仍把会话留在内存（live Session store），而客户端在重启时也可能把上次选中的归档会话重新打开成当前对话。插件绝不趁 live 时删文件：默认继续 409 拒绝；面板在收到 `LIVE_SESSIONS` 后二次确认，将这批归档 ID 登记到 `storages/session-consistency-pending-delete.json`。插件宿主半身下次加载时会尽早（在浏览器端恢复会话之前）读取该队列：只删除此刻仍为 cold 且仍是归档的目标，照常先备份、经宿主服务同步并派发移除；到执行时又变成 live 的 ID 留在队列；已恢复（未归档）、子代理或已不存在的 ID 只丢弃请求不删文件；队列文件损坏则告警并原样保留。**完全退出并重新打开 DSH 后，登记的目标会自动先备份再永久删除**，无需再次点击；若重启后目标仍被别的实例占用，会继续留到下一次启动。

**体检 v2（0.1.7，2026-12-22）**：`GET /session-consistency/api/doctor` 返回 `schemaVersion: 2` 的只读综合报告：

- **兼容旧口径**：`score` 仍由 workspace-doctor 的 `healthScore` 对原有 `findings` 计算（error -15 / warn -8），既有字段 `findings` / `disk` / `dupes` / `docs` / `backups` / `tmp` 全部保留；`findings` 额外带稳定 `id` 与 `suggestion`。
- **统一检查**：新增 `checks`（工作区 findings + `sessionHealth.checks`）与 `summary`（ok/info/warn/error 计数、`issues`、按领域分布）。
- **DSH 会话专项** `sessionHealth`：索引可读性、纯墓碑/陈旧索引残留、孤儿、元数据缓存缺失、宿主内存运行时（含已归档却仍驻留 live 的会话）、延迟删除队列、子代理保护、宿主子代理扫描失败告警；每项带 `level`、`message`、`suggestion`，必要时附 `details.ids`。**专项独立于工作区健康分，不改变 84 分基线口径**。
- **更丰富明细**：`disk` 返回 `byExt` / `topDirs` / `largest` / `errors` / `skip`；`docs` 增加 `ignored` / `ignoredCount`；`dupes` 增加 `scanned` / `candidates`；新增 `usage` 概览（主表 `days`，含总计、活跃天数、最近使用、模型 Top 5、最近 7 个活跃日、同库其它表口径）。
- **面板升级**：健康分与等级、生成时间/耗时、概览统计条；等级筛选（全部/仅问题/通过/提示/警告/错误）、领域下拉、关键词搜索、清空筛选；会话专项统计卡、磁盘 Top 目录/最大文件、超龄备份、tmp 构成、文档忽略引用数、用量概览与模型 Top。
- **AI 修复提示词**：按「警告/错误 → 提示项 → 通过项」分层，附每条建议/证据 ID、会话健康摘要、磁盘 Top、重复文件、断链、备份/tmp、用量与只读/备份/宿主内存态约束，并要求先给修复计划、确认后再动手。

安全：loopback Host 围栏 + `sec-fetch-site: cross-site` 拒绝 + Origin 同源校验；purge/delete 恒先备份（workspace `backup/archived-sessions-<stamp>/`，含 `backup.json` 清单）。

**在线一致性（0.1.4，v3 仍适用）**：DSH 0.3/0.4 的 `workspace.json` 与 projcache 以内存为权威副本，宿主下次归档/恢复/置顶会把整份内存状态写回磁盘。插件不再在宿主运行时直接改盘：清理/删除通过宿主自己的 `WorkspaceRegistry.unpinSession / unarchiveSession / workspace.detachSession` 与 `SessionProjectionCache.table.delete` 让内存与磁盘一起前进，并在完成后核对持久化索引与剩余缓存；拿不到宿主服务（非测试夹具）时宁可在备份前拒绝。日志识别覆盖宿主全部规范文件名 `session[.vN].jsonl[.zstd]`（含 `compression=none` 明文与历史 generation）。

**幽灵会话（0.1.5）**：只摘索引还不够。宿主 `WorkspaceRegistry` 另有一份**内存 header 索引**（`headers` / `sessionPaths`），启动时从持久化列表建立、运行期不清。会话文件删掉后它仍留在索引里，于是宿主的 `sessionKnown()` 闸门放行后续任何 `archiveSession` 请求，把 ID 直接写回 `archivedSessionIds`——表现是「清理成功，过一会儿又出现」，直到重启 DSH 才停。0.1.5 在文件删除后同步移除该 ID 在这四个私有容器里的条目（形状不符则拒绝，不盲改），并用与 `sessionKnown()` 等价的三段检查复核宿主确实不再知晓它。

## 面板挂载点

- `plugins.bundle.config`（按包名 key）→ 插件详情页内嵌面板
- `main` + `sidebar.panellist`（id `session-consistency`，order 31，紧随 usage-stats）→ 独立全局面板「会话管理」

## 仓库结构

```
.
├── package.json        # dsh.bundle.patch + dsh.client.inject 声明
├── cordis.patch.yml    # 一行 insert 挂载宿主半身
├── index.js            # 宿主半身：prefix 路由 /session-consistency/api（ESM，零依赖）
├── client.js           # 浏览器半身：手写 __ModuleLoader__ 工厂（React，无构建）
├── icon.svg / LICENSE
├── README.md
├── test-host.cjs       # 仅测试：带权威内存态的 WorkspaceRegistry / SessionProjectionCache 替身
└── *-test.cjs / *-check.cjs / client-smoke.mjs / plugin-test.mjs
```

## 测试

```powershell
node plugin-test.mjs       # 宿主半身 12 项（假 webServer + 真 HTTP + 假 .dsh 树 + mock 宿主服务；含六状态、子代理保护、宿主回写不复活、/host 诊断）
node client-smoke.mjs      # 浏览器半身冒烟 2 项（假 ModuleLoader + 假 React + dsh 风格断言）
node delete-test.cjs       # 永久删除 22 项（dry-run 只读/护栏/三处删除/备份清单/includeUnhidden/宿主同步且回写不复活）
node delete-ui-test.cjs    # 列表 UI 14 项（合并列表/勾选框计数/统计条/批量条/仅孤儿时开关可见/归档筛选标签）
node ux-test.cjs           # 交互体验 22 项（排序/空态出口/静默刷新/快捷键/无内联样式/删除预览/超时/竞态/复制 ID/体检重试）
node integ-check.cjs       # 集成验证 8 项（真宿主路由 + 假 React 全链路渲染）
node host-guard-test.cjs   # 宿主安全护栏 19 项（缺服务拒绝、活会话拒绝、明文/v3/v0 日志删除备份、未装载陈旧缓存清理、宿主私有 header 索引遗忘与归档拒绝、UTF-8 分块）
node pending-delete-test.cjs # 延迟删除 26 项（409 结构化 live 拒绝、deferLive 只登记 live 归档、cold 立即备份删除、启动队列在 cold 时自动执行/仍 live 时保留、已恢复目标丢弃、损坏队列保留、恢复/重归档撤销队列、purge 畸形 ids fail-closed、skipped 响应）
node doctor-test.cjs       # 体检 v2 后端 17 项（schemaVersion=2、旧字段兼容、会话专项/残留/孤儿/live 归档/延迟删除、统一 checks/summary、磁盘/文档/用量明细、只读、缺库/缺 usage.mjs 兼容、sessions.get 抛错降级、原型键计数）
node safety-ui-test.cjs    # 行为级 UI 回归 62 项（子代理只读展示、孤儿计划与确认一致、删除预览绑定、live 归档登记下次启动删除/取消登记、混合 live+cold、体检 v2 统计/筛选/提示词/旧报告健壮性、领域筛选刷新复位）
node regression-test.cjs   # 2026-12-21 宿主端回归 54 项（日志头识别子代理、0 字节日志、预检顺序、缺失 persistence/headers fail-closed、批量 listing、清理 ids 绑定、RPC envelope/cookie/base 不串端口、无数据归档拒绝、未入索引的归档会话恢复、api-session/removed 派发边界与监听器异常隔离）
node regression-ui-test.cjs # 2026-12-21 客户端回归 49 项（250 行全选、跨筛选资格、清理预览 ids、计划失败重试、status/plan 解耦、假备份提示、宿主 locale 含等值 key、a11y、窄屏换行、2300 目标分片清理与后续批失败提示）
node workspace-v3-test.cjs # workspace v3 回归 24 项（defaultEnvironmentId 目录解析、Doctor 根、删除/清理备份位置、宿主回写不复活、环境失效/损坏回退与 DSH_HOME 备份兜底）
node workspace-v3-deep-test.cjs # workspace v3 深度回归 30 项（解析优先级/相对路径/根相对路径/普通文件/原型键、v3 延迟删除与 apply() 启动接线、backup.json 清单、备份恢复 round-trip）
```

合计 **361 项**（307 项 0.1.8 基线 + 24 项 workspace v3 回归 + 30 项 workspace v3 深度回归）。

## 0.1.9：2026-12-24 workspace v3 适配

- **目录解析**：DSH 0.4.0-alpha.1 将 `workspace.json` 升为 v3，工作区记录不再有 `path`，改为 `defaultEnvironmentId` → `tables.environments[id].resources[0].path`。`resolveBackupDir` 与 `resolveWorkspaceRoot` 统一按「默认工作区 → `global.workspaceIds` 展示顺序 → 其余记录」查找第一个存在的主目录，并保留 v2 `record.path` 回退。
- **主目录语义**：只取环境的 `resources[0]`（主目录），不会把同一环境的第二资源误当工作区根；默认环境主目录失效时回退到下一个工作区的主目录，全部失效时 Doctor 仍返回原错误。
- **损坏记录兜底**：悬空的 `defaultEnvironmentId`、非 `dir` 资源、相对路径、指向普通文件的路径都不会被当作工作区根；无可用主目录时备份回退到 `~/.dsh/backup/`，Doctor 仍返回 `workspace root not found`。
- **在线一致性**：v3 的 `sessionIds` 仍是数组，归档/置顶集合与 `WorkspaceRegistry` 的 `list()/detachSession()/unarchiveSession()/unpinSession()` 形状未变；删除与清理继续走宿主服务同步内存与磁盘，`unit` 与 `environments` 原样保留。
- **启动延迟删除与恢复**：v3 下启动队列仍只删 cold 归档目标，备份落在环境主目录的 `backup/`；`apply()` 冷启动接线也会自动执行；`backup.json` 清单、`workspace.json.before` + 日志 + projcache 副本可完整恢复原始归档会话。
- **验证**：新增 24 项 v3 回归 + 30 项深度回归；14 个测试入口共 **361 项**全部通过，整套测试连续 3 轮 14/14 入口通过；6 组定向故障注入均被测试捕获。对本机真实 v3 数据只读复核：60 个会话（active 6 / archived 10 / subagent 44），Doctor 解析到默认工作区根、健康分 84，`workspace.json` SHA-256 前后一致。
- **发布与部署**：`package.json` 与 `PLUGIN_BUILD` 均为 **0.1.9**；发布资产 `dsh-session-consistency-0.1.9.tgz`。宿主半有修改，部署后需**完全退出并重新打开 DSH**；客户端半刷新页面取新包。

## 0.1.8：2026-12-23 全面审计修复

- **`/purge` 预览绑定 fail-closed**：显式 `ids` 为字符串/null 时返回 400，不再当作未绑定而清理全部残留；`ids:[]` 仍绑定空集返回 nothingToDo；`apply:true` 不带 `ids` 的既有调用仍兼容。
- **恢复/重新归档撤销延迟删除**：`/archive` 成功恢复或重新归档后从待删队列移除对应 ID（返回 `pendingCancelled`），避免“恢复→再归档→重启后被旧请求删除”；即使恢复是在官方侧栏完成、随后经本面板重新归档也会撤销。
- **Doctor 向后兼容与降级**：`usage.mjs` 改为可选导入，旧版 workspace-doctor 缺该模块仍能产出体检报告，仅用量概览降级；`sessions.list/get` 抛错时会话专项降级为提示、不再让整份 `/doctor` 返回 500，意外异常也只产生 warn check 并保留工作区 findings/score。`doctorSummary` 改用 null-prototype 领域表，`__proto__`/`constructor` 等领域名不会污染原型或丢计数。
- **延迟删除响应补 `skipped`**：`deferLive` 混合批返回被跳过的未归档/子代理目标原因；`addPendingDeletes` 写入前校验 session ID，避免写出读取端判 corrupt 的队列。
- **客户端健壮性**：兼容旧 CLI/字段不全的 Doctor 报告（缺失数组/计数字段不再出现 `undefined`/`NaN` 或崩溃）；空检查项显示「所有检查项均通过」；刷新后消失的领域筛选真正清回全部，领域回归时不静默复活。
- **混合 live+cold 删除**：二次确认文案说明另有可立即删除的 cold 数量；确认后发送全部预览目标并带 `deferLive:true`，cold 立即备份删除、live 入队，成功提示合并显示并清空选择。
- **清理与可访问性**：移除已无用的 `layout` 注入（`inject` 仅 `["slots","locale"]`）；AI 提示词 textarea 补 `aria-label`。
- **验证**：12 个入口共 **307 项**全部通过；真实宿主只读探测 `/host`、`/status`、`/plan`、`/doctor` 正常，未授权 401、跨站 403、坏 JSON 400、超大 body 413、未知端点 404；未在真实数据上执行删除/归档/恢复。

## 0.1.7：2026-12-22 延迟删除、体检 v2 与界面整理

- **删除后侧栏残留「未分组」**：`purge`/`delete` 全部成功后逐条 `ctx.emit('api-session/removed', id)`，经官方 Gateway 白名单转发到客户端 `handleSessionRemoved`，从 summary 池移除旧行；返回值 `removedDispatched` 只计成功派发，失败/跳过/预检拒绝不派发，单个监听器异常不回滚删除。新增 11 项边界回归。
- **归档会话延迟删除**：live 归档会话默认 409 `LIVE_SESSIONS` 拒绝并返回占用 ID；面板二次确认可登记「下次启动自动删除」，写入 `storages/session-consistency-pending-delete.json`；宿主半身下次加载时尽早执行，只删此刻 cold 且仍归档的目标，照常先备份、经宿主服务同步并派发移除；仍 live 的保留，已恢复/子代理/已消失的丢弃，损坏队列原样保留并告警。`deferLive` 不能与 `includeUnhidden` 同用。
- **体检 v2**：保留 workspace-doctor 84 分口径与全部旧字段；新增 `schemaVersion:2`、`checks`、`summary`、`sessionHealth`（索引/残留/孤儿/缓存/内存运行时/延迟删除/子代理专项）、`usage` 用量概览与更丰富 `disk`/`docs`/`dupes` 明细；面板增加健康等级、概览统计条、等级/领域/关键词筛选、会话专项卡片、磁盘 Top/超龄备份/tmp/用量/文档忽略提示；AI 修复提示词按严重度分层并附建议/证据/会话健康/用量/约束。共新增 14 项后端 + 13 项 UI 回归。
- **界面整理**：“隐藏中”筛选与提示统一改为“已归档”，去掉归档行重复徽章；移除面板顶部返回按钮及相关的 `goBack` 注入、面板历史跟踪与样式。
- **验证**：12 个测试入口共 **286 项**通过；真实工作区只读体检 1.57s / 报告 43KB / 84 分 / 43 组重复 / 8 项超龄备份 / 0 断链；`package.json` 与 `GET /host` 的 build 均为 `0.1.7`。版本发布资产由 `tools/submit-session-consistency.mjs` 生成并上传。

## 0.1.6：2026-12-21 全面审计加固

- **子代理保护不再只看缓存**：`host.sessionPersistence.list()` 的日志头 `origin:"subagent"`（或旧日志的 parent+depth）优先标记子代理；即使 projcache 缺失或过期、甚至索引里残留 archived 标志，也按 `subagent` 只读展示，不进入清理/归档/删除。`includeUnhidden` 也不例外；宿主列表扫描失败时，含孤儿的清理与任何永久删除/归档操作 fail-closed（503），只读 `/status` 带 `warnings`。
- **在线写入先做完整预检**：`workspaceRegistry`、`sessionProjectionCache.table`、live `sessions`、`sessionPersistence.list` 服务及私有 header 索引形状在备份/任何改动之前一次校验。第二轮机审补齐：缺少 persistence 服务、`list()` 返回非数组、`workspaceRegistry.headers` 容器缺失（改名/移除）均拒绝执行而不是当成空索引/已验证；旧顺序会先删投影缓存，再在 header 形状异常时抛错，留下半清理状态。
- **持久化复核只扫一次且不吞错**：`forgetRemovedSessions` 整批只调用一次 `persistence.list()`（旧实现每个 ID 扫全库），失败返回 `hostVerified:false` + `hostVerificationError`，不再把失败列表当成“宿主已遗忘”的证据。
- **清理/删除竞态加固**：进程内 `runExclusive` 串行化归档、清理、删除的预览→备份→宿主同步→unlink；`purge apply` 接受 `ids` 并与新计划取交集，客户端发送预览目标，确认期间新增残留不会被顺带清理；`delete apply` 仍在锁内重算归档资格。无 `nothingToDo` 时不再显示虚假的备份路径。
- **残留判定与安全边界**：0 字节日志文件不算有效数据（归入 tombstone/missing）；无日志数据的会话拒绝归档/恢复；`subagent`/`orphan`/无数据行不参与批量归档或恢复；可选孤儿开关在每次成功清理后复位。
- **批量与界面**：宿主批量上限 200 → 1000（覆盖 1000 个 UUID 仍在 64 KiB 请求体内；请求体预算 256 KiB），ID 去重；客户端清理按 1000 个预览目标分片顺序 apply（每片仍与最新计划取交集），2300 目标分 3 批、不撞请求体上限，后续批失败会如实报告已清理数量与已完成批次的备份；列表不再截断 200 行，全选真正选中所有筛选结果；刷新拆成 status/plan 独立落盘，plan 失败保留新列表并移除旧选择/旧计划；切换孤儿开关时保留清理卡、开关与重试入口。
- **体验与可访问性**：宿主 locale 优先于 `navigator.language`；第二轮修复英文译名恰好等于 key（`total`/`hidden`）时误回退中文混排的问题；Switch、搜索框、行操作按钮补可访问名称，表头支持 `mixed/indeterminate`，提示横幅分 `role=status/alert`，分组标签本地化；窄屏行可换行（标题保留最小伸缩基准）；子代理按可见 label 排序；体检空提示词不再误报“全部 healthy”，网络错误不再误附缺库诊断，复制失败改用错误横幅；重复成功提示会重置 4.5s 定时器；客户端超时文案本地化。
- **其它二轮修复**：`mintCookie` 兼容 credentials 记录位于 EOF/无尾随空白及带引号/base64 字符；默认工作区路径失效时 backup/doctor 回退到其它存在的工作区；`detectHostBase` 不再跨 ctx 缓存端口（修复同进程切换端口/夹具多实例时 RPC 发往已关闭旧端口）；新增 archive/restore 宿主 RPC envelope、auth cookie 与同源 Origin 的假服务器回归；修复红队确认的回归——已归档、日志完好但不在 `workspace.sessionIds`（删除工作区后的合法 DSH 状态）的会话恢复被误拒，现归档仍要求索引成员而恢复按 `archivedSessionIds` 存在 + 日志完好 + 非子代理放行。
- **验证**：10 个测试入口共 222 项；真实 `~/.dsh` 只读复核为 43 会话（active 16 / archived 12 / subagent 15 / 其余 0），`/plan` 目标为空；真实日志头统计 origin=subagent 15 与缓存识别一致。升级 0.1.6 后因宿主半改动需整体重启 DSH。

## 0.1.5 修复

- **修掉「清理后又回来」的第二种形态**：真实事故——6 个带日志的归档会话在 0.1.4 下被 delete 两次、purge 一次，仍反复出现在 `archivedSessionIds`。根因是宿主内存 header 索引让已删会话保持「已知」，任何归档请求都能把它写回。现在删除/清理在文件 unlink 之后移除宿主私有 header 索引条目并复核；之后对它的归档请求由宿主自己以 `WorkspaceUnknownSessionError` 拒绝。
- `GET /host?ids=` 只读诊断：逐个报告会话在 live store / header 索引 / 归档集 / 持久化列表的存在性，用来区分「文件还在」「只是归档标记」「宿主仍记着」三种残留。
- apply 结果新增 `forgottenByHost` 与 `stillKnownByHost`。

## 0.1.4 安全加固

- **修掉「删了又回来」**：真实事故证据（当时的本地备份 archived-sessions-20261217-211323-804-vht0，已于 2026-12-22 清理）显示 0.1.3 直接改盘后，16 个已删 ID 被宿主内存旧态全部写回。0.1.4 的 purge/delete 经运行中宿主服务同步内存与持久态；测试替身会在删除后模拟宿主归档/置顶/回写缓存，断言已删 ID 不再复活。缺少宿主服务时在备份前拒绝，不再静默直改索引。
- **子代理不再是孤儿**：识别 projcache `record.rows.subagent.identity`，新增独立状态 `subagent`（含 `subagent: {mode,label}`），列表显示其 label 且只读；`summary` 新增 `subagent` 计数；清理/孤儿开关/归档都不会触碰子代理。
- **日志变体不再误判为残留**：按 DSH 0.3 规范识别 `session.jsonl`、`session.vN.jsonl` 及 `.zstd` 后缀；备份逐个校验实际日志文件大小，清单 `targets[].logFiles` 记录文件名。
- **预防性删除**：删除先 dry-run，apply 只发送预览确认过的目标 ID；确认期间被归档/解归档不会让实际删除多于确认。所有破坏性/归档操作在途时锁定勾选、行操作、批量条与清理开关；孤儿开关切换立即作废旧计划，静默刷新也继续使用当前开关值，确认数字与实际一致。
- **其它**：请求体 UTF-8 多字节跨块不再损坏；体检刷新会清空旧 AI 提示词；写请求超时提示明确「宿主可能仍会完成，重试前先刷新」；表头全选与错误关闭按钮补充可访问名称。

## 0.1.3 改进

后端：

- **会话日志是唯一“数据在位”凭证**：目录存在但 `session.v4.jsonl.zstd` 缺失（或只剩 projcache）不再算 `archived` / `active`，而是 `tombstone` / `missing`，可被清理；空目录同样纳入备份。
- **备份可审计**：每次 purge/delete 在备份目录写 `backup.json`（版本、类别、目标 id/状态/是否含日志/目录名/缓存名），并逐个目标校验副本大小；校验失败直接中止，不删任何数据。
- `delete`/`purge` 返回值新增 `backupManifest` 路径。

前端：

- **清理目标可预览**：展开后逐条显示状态、标题、ID、大小，以及“无日志 / 有缓存”标记。
- **批量归档增加确认**（会触发宿主 `stopActivity`），避免一次误归档一批运行中的会话。
- **请求超时 + 竞态防护**：读请求 30s、写请求 180s；递增序号保证慢响应不覆盖新数据。
- 每行新增「复制 ID」；体检失败可就地「重试」；移除无用的 `selectAllHidden` 死代码。

## 0.1.2 修复与优化

后端：

- **归档判定优先于 active**：真实 DSH 索引里 `archivedSessionIds` 是 `sessionIds` 的子集，旧逻辑先判 active，导致所有归档会话都被误报成 active（归档数恒为 0）
- **批量清理只清残留**：没有会话目录的归档、墓碑、陈旧索引才进清理计划；数据完好的归档会话不再有被误删风险
- **索引原子写入**：先写临时文件再 rename，崩溃不会留下半个 `workspace.json`；不再在 `storages/` 额外留下 `.before`
- **删除一致性**：delete/purge 同步清理 `pinnedSessionIds`；delete 返回实际 `diskBytes`（前端提示不再恒为 0）
- **宿主 RPC 地址**：归档/恢复改用当前请求的 Host（仍优先 `ctx`/`DSH_WEB_URL`），端口漂移不再失效；缺失的凭据路径改为跟随 `DSH_HOME`
- **备份目录唯一**：时间戳追加毫秒 + 随机后缀，同秒内两次操作不再合并备份
- **错误可见**：`workspace.json` 解析失败、索引写入失败等会回传真实原因，而不是笼统的 `internal error`；doctor 缺库只缓存 30s，补装后无需重启

前端：

- **成功提示不再被静默刷新抹掉**（此前 `refresh(true)` 会立刻 `setMessage(null)`，4.5s 自动消失形同虚设）
- **删除先 dry-run 预览再确认**：确认框显示真正可删数量与将被跳过的未归档数量
- **归档失败不再被成功提示掩盖**：部分失败会同时给出成功数与第一条失败原因；无数据会话禁用归档/恢复
- **筛选空态给出「清空筛选」出口**；清理卡展示残留分类与孤儿未勾选提示
- 归档确认文案接入中英文案；复选框补 `aria-label`

## 已知限制

- 工作区体检依赖工作区内 `tools/workspace-doctor/lib`，缺失时该标签页降级提示
- 删除与清理会改动 DSH 数据目录，大规模清理建议先退出其他 DSH 实例
- 在线同步依赖 DSH 0.3/0.4（workspace v3）运行时的 `ctx.get('workspaceRegistry')` / `sessionProjectionCache` 服务形状；服务缺失或形状变化时清理/删除会拒绝并保留备份前的原状。删除/清理中途文件系统失败不会自动回滚，错误会带上备份位置，可按 `backup.json` 手工恢复
- 宿主会把刚归档/仍在运行的会话保留在 live Session store 中（归档只停工作不卸载）。插件绝不直接删除 live 会话的文件；即时删除返回 409 `LIVE_SESSIONS`，面板可登记「下次启动自动删除」。登记后需**完全退出并重新打开 DSH**；下次启动时插件会先备份再删 cold 的归档目标，若届时仍为 live 或队列文件损坏则保留队列 / 不删。宿主同步阶段若中途失败，已完成的 unarchive/detach 不会自动补偿，可能留下暂未索引的数据文件；备份和 `backup.json` 可用于恢复，建议大清理前退出其他 DSH 实例
- 只读缓存/索引在屏幕上的刷新仍受宿主内存态约束；极老旧 DSH 若把子代理写成其他字段，插件会保守按孤儿处理（仍先备份），升级到本版前请先确认孤儿不是子代理
- 浏览器半身为手写工厂（无 tsdown/tsc），未做类型检查
- 单次批量操作最多 1000 个 ID；超过时界面/接口明确提示分批操作，不会静默截断
- 宿主 `sessionPersistence.list()` 同时提供子代理判定与删除后的持久化复核；列表失败时 `/status` 仍可只读展示并附 `warnings`，但含孤儿的清理、归档/恢复与永久删除会 fail-closed 拒绝

## License

MIT © SilverIodide42
