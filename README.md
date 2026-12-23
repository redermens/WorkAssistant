# 工作助手 2.0 · Work Assistant

Windows 单机、个人使用、本地数据优先的桌面工作台。2.0 已从旧 WPF 原型迁移到
**Electron + React + TypeScript + SQLite**：自动计时、彩色计划月历、DSH 工作流、
周/月/季总结和长时工作休息提醒都在一个应用内完成。

旧 WPF 源码（`src/`、`WorkAssistant.sln`）和旧发布包（`dist/WorkAssistant-v1.1.0-win-x64.zip`）
保留作原型，不再扩展。

## 安装与运行

**安装包：** [WorkAssistant-Setup-2.0.0-x64.exe](desktop/release/WorkAssistant-Setup-2.0.0-x64.exe)

- Windows 10 x64；NSIS 每用户安装，可选择目录；创建桌面和开始菜单快捷方式。
- 安装包未做代码签名，首次运行可能触发 Windows SmartScreen 提示。
- 也可以直接运行已解包的 [工作助手.exe](desktop/release/win-unpacked/工作助手.exe)。
- 数据保存在 `%LOCALAPPDATA%\WorkAssistant`（可用环境变量 `WORK_ASSISTANT_DATA_DIR` 覆盖），
  包括 `workassistant.db`、`agent-runs/`、`worktrees/`、`logs/`，不会上传到云端。
- 如果从受限终端、远程会话或沙箱中启动时没有出现窗口，可临时使用
  `工作助手.exe --no-sandbox` 启动；从开始菜单日常启动不需要这个参数。
- 若机器环境变量里有 `ELECTRON_RUN_AS_NODE=1`，启动 Electron 应用前需要移除它，
  否则 Electron 会把可执行文件当作 Node 运行。

> 当前本机备注：打包后的应用已在 Electron 45.8.2 下实际启动验证（主进程初始化、托盘、
> 窗口与 SQLite 数据库创建成功）。由于本次会话宿主限制，启动验证使用了 `--no-sandbox`；
> 安装器静默安装到临时目录的测试在当前桌面会话中超时，未能完成。

## 界面预览

以下图片来自内置 `?demo=1` 预览数据，由 Chromium（Edge 无头模式）实际渲染；仅用于展示界面，
不是用户真实数据，报告文字为示例内容，也不代表已完成的 DSH 调用。

| 时间概览 | 工作计划 |
| --- | --- |
| ![时间概览](desktop/screenshots/overview.png) | ![工作计划](desktop/screenshots/plans.png) |

| 日程总结 | 设置 |
| --- | --- |
| ![日程总结](desktop/screenshots/reports.png) | ![设置](desktop/screenshots/settings.png) |

| DSH 工作执行（待验收） | 休息提醒 |
| --- | --- |
| ![工作执行](desktop/screenshots/runs.png) | ![休息提醒](desktop/screenshots/reminder.png) |

## 功能

### 时间概览与计时

- 工作日为 **06:00 — 次日 02:00**；凌晨 02:00–06:00 为休息时段。凌晨 00:00–02:00
  的时长仍归入前一个工作日。
- 主进程按秒采样并写入 SQLite；电脑睡眠、事件循环中断留下的大间隔不会计入。
- 默认口径为“电脑运行即计时”；可在设置开启“仅在使用电脑时计时”，此时锁屏或键鼠空闲
  超过阈值（1–30 分钟）暂停计时。支持手动暂停/继续。
- 首页显示当前工作日时长、近 7 个工作日累计、日均、最长工作日与柱状图；每次打开时
  还会显示最近一次已结束工作日的历史数据。

### 工作计划

- 周一开头的月历，按日期展示计划色条（最多 2 项，超出显示 `+N 项`）；切换月份、回到本月。
- 新建/编辑/删除/标记完成，字段包括：标题、开始和截止时间、紧急程度（低/中/高/紧急）、
  任务类型、工作区、工作目标、交付结果、状态。
- 两种任务类型：
  - **行政 / 通用任务**：不绑定仓库；DSH 在应用管理的独立运行目录工作，成果作为文字交付。
  - **工作区任务**：必须绑定已有 Git 仓库；启动/确认后从当前 HEAD 创建独立
    Git worktree 和新分支 `workassistant/<日期>-<runId>`，不直接修改用户原工作区。
- 工作区任务的启动窗口会显示仓库状态、未提交改动数量，并说明未提交改动不会进入工作树。

### DSH 工作流

1. **启动工作** — 默认进入澄清阶段；也可勾选“跳过澄清，直接执行”。
2. **澄清与方案讨论** — 每一轮都启动新的 DSH headless 会话，完整提示词、计划、已确认修改与
   全部相关历史写入 `request.md`。澄清阶段要求 DSH 只讨论，不修改文件、不提交。
3. **确认方案** — 用户可修改确认版目标与交付标准，保存到计划后才进入执行。
4. **执行** — DSH 在工作树（或行政任务的独立目录）中工作；工作树任务每 30 秒自动尝试
   创建 checkpoint 提交，DSH 自行提交的 commit 与结束时剩余改动也会记入 Git 检查点。
5. **待验收** — 展示 DSH 最终结果、检查点与分支信息。用户可填写验收摘要并“验收通过并完成计划”，
   也可提交反馈继续修改。只有验收通过才把计划置为 `completed` 并写入 `CompletedAt`。
6. **验收后** — 工作区任务可在 UI 点击“合并回原分支”。合并前会检查原分支和未提交改动；
   合并失败会中止并保留工作分支，不会强行覆盖。

失败可重试当前阶段，澄清/执行/待验收可取消。每个运行目录、消息、检查点都保存在本机 SQLite
与 `agent-runs/`、`worktrees/` 下，可追溯。

> 第一版执行 Agent 固定为 **DSH**（`dsh --profile headless "<读取 .workassistant/request.md 的短指令>"`）。
> API Key / 登录凭据由 DSH 自己管理，工作助手不保存 Key。短命令行只含静态指令，
> 完整提示词写入运行目录的 `.workassistant/request.md`，避免 Windows 命令行长度限制。

### 日程总结

- 支持周报（ISO 周，周一至周日）、月报（自然月）、季报（自然季度），可切换上一个/下一个周期、
  回到本期（不允许导航到未来周期）。
- DSH 接收本期的已完成任务（按完成时间）、未完成任务（按开始时间）、目标/交付、验收摘要与
  汇总计时后生成 Markdown 报告。支持复制、导出 `.md` 文件、保存历史报告。
- 三种格式：**简洁要点**（约 200 字）、**详细复盘**（分节）、**自定义格式**（自己的栏目、
  结构和语气要求）。修改格式只影响之后生成的报告。
- 自动总结开关：周/月/季分别控制。设置开启时，在每个周期结束后的 24 小时内自动生成上一期
  总结；错过时下次启动会补跑。每个周期当前会话最多尝试一次，避免反复调用失败的 DSH。
  自动生成的报告保存在历史记录中。

### 长时工作提醒

- 默认连续工作 60 分钟弹出置顶休息提醒；可调间隔（25/45/60/90/120 分钟）和稍后提醒
  （5/10/15/30 分钟）。
- 提醒窗口可“稍后提醒”或“知道了，开始休息”；关闭窗口或点击 X 视为不稍后。
- 手动暂停、电脑睡眠、离开工作日时段、锁屏或开启空闲暂停且键鼠空闲时，连续工作时长清零。
- 设置页提供“保存并试弹提醒”预览，不影响真实连续工作计时。

### 设置、托盘与更新

- 计时口径和空闲阈值、提醒、关闭窗口最小化到托盘、开机自启动、DSH 命令/profile/单次超时、
  自动报告、更新源。
- 关闭窗口后仍在后台计时、调度工作流和提醒；右键托盘可打开、暂停/继续、退出。
- electron-updater 使用 generic 更新源：设置页填写更新地址，安装版启动时可按开关自动检查。
  首次发布使用占位 URL（`https://updates.example.invalid/workassistant/win/`），
  正式分发前需改为真实内网/HTTPS 地址、签名证书和发布证书。
- 用户数据不随卸载删除；升级时保留。

## 架构

```
desktop/
  src/shared/        纯共享类型、时间/周期算法、提示词、报告构建、设置归一化
  src/main/          Electron 主进程：
    main.ts           窗口、托盘、IPC、电源事件、自动更新、托盘菜单
    preload.ts        contextBridge 暴露类型化工作助手 API
    database.ts       better-sqlite3（WAL、迁移、计划/运行/消息/检查点/报告/计时区间）
    timeTracker.ts    06:00–02:00 工作日计时与快照
    reminder.ts       连续工作提醒状态机
    dshRunner.ts      PATH 解析、.cmd 引号包装、request.md、超时/取消进程树
    workflowService.ts 澄清/确认/执行/反馈/重试/取消/验收/合并
    gitService.ts    仓库检查、worktree、排除文件、checkpoint、提交列表、合并
    reportService.ts 周期工时、DSH 总结、格式、自动报告调度
  src/renderer/      React 19 + TypeScript；Vite 风格的纯 CSS；Renderer 用 Rollup 打包
    demoApi.ts        仅 ?demo=1 时启用的内存演示数据，用于视觉预览/截图
  scripts/build-renderer.mjs   Rollup + TypeScript 插件，不依赖外部浏览器服务
  tests/core.test.ts          Vitest：15 个自动化用例
  tests/node-smoke.ts         纯 Node 冒烟测试（编译到 dist-tests 运行）
desktop/resources/   应用图标
desktop/release/     NSIS 安装包、latest.yml、blockmap、win-unpacked 解包目录
```

主进程与渲染进程通过 `preload.ts` 的 `window.workAssistant` 类型化 IPC 接口通信。
Renderer 使用 `contextIsolation: true`、`nodeIntegration: false`；Markdown 由
react-markdown + remark-gfm 渲染，默认不执行原始 HTML。工作流、计时、提醒、报告均由主进程
驱动，不依赖渲染进程是否在前台。

### 本地数据

- `%LOCALAPPDATA%\WorkAssistant\workassistant.db` — 所有结构化数据（WAL 模式）。
- `%LOCALAPPDATA%\WorkAssistant\agent-runs\<runId>\...\.workassistant\request.md` — DSH 每轮完整请求。
- `%LOCALAPPDATA%\WorkAssistant\worktrees\<runId 前 8 位>` — 工作区任务独立 Git worktree。
- `%LOCALAPPDATA%\WorkAssistant\logs\app.log` — 主进程异常日志（`WORK_ASSISTANT_DEBUG=1` 时
  另有启动诊断 `debug.log`）。
- 原生 SQLite 依赖 `better-sqlite3@13.2.0` 要求 Node ≥22，因此打包使用 **Electron 45.8.2
  （内置 Node 24）**；不要降回 Electron 33，否则会在打开数据库时原生崩溃。

## 从源码开发

环境：Windows 10/11 x64、Node.js ≥24、npm ≥11、Git（工作区任务需要）、
本机可用的 `dsh` CLI。开发时本机环境变量 `ELECTRON_RUN_AS_NODE` 若为 1 请先移除。

```powershell
cd desktop
npm install --ignore-scripts   # 原生依赖已有预编译文件；本机 npm 默认缓存不可写时可设置 npm_config_cache
npm run build                  # tsc --noEmit 检查由下方手动执行；build = 主进程 tsc + 渲染器 Rollup
npm run dev                    # build 后启动 Electron
npm test                       # Vitest（需要本机允许 Node 子进程，以运行 Git/DSH 测试）
npm run dist                   # 构建 NSIS 安装包，输出到 desktop/release
```

- `npm run build:main` 用 `tsc -p tsconfig.main.json` 输出到 `dist-electron/`；`main.ts` 指向
  `dist-electron/main/main.js`。
- `npm run build:renderer` 用 Rollup 把 `index.tsx` / `reminder.tsx` 分别打包到
  `dist/renderer/index.js`、`reminder.js`，并复制 HTML/CSS。
- 在本机受限 DSH 沙箱中 esbuild / Vitest 子进程无法启动；本次构建改用纯 JS 的 tsc + Rollup，
  测试在放宽进程权限的一轮中运行成功。正常的开发机 `npm test` 不受此限制。
- 打包前可先 `node node_modules/typescript/bin/tsc --noEmit`。
- 打包本机需要的 electron-builder 镜像/cache 环境变量：
  `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`、
  `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`、
  `electron_config_cache=<workspace>/.electron-cache`、`ELECTRON_BUILDER_CACHE=<workspace>/.electron-builder-cache`、
  `TEMP=TMP=<可写临时目录>`（NSIS makensis 需要可写 TEMP）。
- `electron-builder` 的 `npmRebuild` 设为 `false`：better-sqlite3 使用包内 N-API 预编译
  `win32-x64.node`，并通过 `asarUnpack` 在安装包中解包。

### DSH 配置与当前环境说明

- 默认命令 `dsh`、profile `headless`、单次超时 600 秒，可在设置中改。工作助手的“检测 DSH”
  只执行 `dsh --version`。
- 请在 DSH 内配置自己的模型/API 凭据；本应用不会读取或保存 Key。
- 本次构建环境中的全局 DSH CLI 为 `0.1.0-rc.7`。对真实 DSH 的小任务试探在 CLI profile
  加载阶段失败，报错为：`credentials-local: the value for "version" in
  C:\Users\94249\.dsh\.credentials.yaml must be a string`。这不是工作助手调用封装的问题，
  而是本机 DSH CLI 与其凭据文件版本不匹配；需要修复/升级 DSH CLI 或修正 DSH 凭据配置后，
  在设置页点“保存并检测 DSH”并启动一个行政任务确认。试探过程中 DSH 自动创建了
  `C:\Users\94249\.dsh\profiles\headless\` 的默认 profile 文件。
- 因此，**真实 DSH 端到端生成尚未在本机成功完成**；工作流/runner 已用测试用 `.cmd`
  假 DSH 验证参数、request.md、进程树超时与超时/取消路径。修复 DSH CLI 后首选验证一个
  行政任务：启动 → 澄清 → 确认 → 待验收，再验证工作区任务和合并分支。

## 已完成的验证

- `tsc --noEmit`（renderer + main + tests）通过。
- `tsc -p tsconfig.main.json` 和 `node scripts/build-renderer.mjs` 通过。
- Vitest 15/15 通过，覆盖：工作日/跨日与月/季周期、提醒状态机、提示词、SQLite 字段往返、
  计时与休眠/暂停、行政任务 DSH 工作流（澄清→回复→确认→执行→反馈→验收）、跳过澄清、
  失败重试、报告生成、真实临时 Git 仓库的 worktree 创建/检查点/合并回主分支、以及通过
  `.cmd` 包装调用模拟 DSH 并读取 request.md。
- 额外纯 Node 冒烟测试 9/9 通过（`tests/node-smoke.ts`；编译到 `dist-tests/tests/node-smoke.js`）。
- Electron 45.8.2 + 打包后的 `win-unpacked\工作助手.exe`：在清除宿主 `ELECTRON_RUN_AS_NODE`
  并使用 `--no-sandbox --disable-gpu` 启动时实际存活，主进程日志到达 `window-created` /
  `initialize-complete`，创建了 `workassistant.db` 和 SQLite WAL；窗口标题为“工作助手”。
- 打包产物：`desktop/release/WorkAssistant-Setup-2.0.0-x64.exe`（133,588,094 字节）、
  `latest.yml`、`WorkAssistant-Setup-2.0.0-x64.exe.blockmap`、`win-unpacked/`。
- **未完成/需人工确认**：真实 DSH 端到端（依赖修复本机 DSH CLI 凭据）；安装器在静默模式
  下的实际安装（当前桌面会话中超时）；无签名的 SmartScreen/正式分发签名；自动更新需要真实
  HTTPS 内网更新源后才能做端到端验证；普通（不带 `--no-sandbox`）启动在本次受限宿主中
  未成功，建议在正常 Windows 桌面上从开始菜单启动验收。

## 旧版 WPF 原型

旧版 v1.1 的 WPF 项目、旧截图 `assets/` 和旧发布包 `dist/WorkAssistant-v1.1.0-win-x64.zip`
均保留，不再继续开发。旧版说明可从历史版本查看；新开发、安装和配置请以本 README 为准。
