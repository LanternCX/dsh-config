# 安装工作树工作流插件（`dsh-plugin-worktree-flow`）

> 版本门禁：精确支持的上游 DSH 版本与适用 profile 以 [`.dsh/compat.json`](../../.dsh/compat.json) 和本插件 [`package.json`](./package.json) 的 `dshCompat` 为准（完整 tag 定位与跨端安装流程见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)），基于官方 `@deepseek-ai/dsh-experimental-forge-bundle`。安装前必须先执行 `node .dsh/preflight.mjs --profile <profile>`（`<profile>` 为 `web` 或 `desktop`），版本不匹配或无法识别时立即中止，禁止执行 `dsh plugin add` 或修改目标 profile。

## 运行文件

在线安装时，先按 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md) 定位匹配本机 DSH 版本的不可变 tag `<tag>`，再从 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/plugins/worktree-flow/` 获取以下 4 个文件并保存到本机目录（如 `~/.dsh/plugins/worktree-flow/`）：

- `package.json`：插件清单、客户端注入依赖与组合包声明
- `index.mjs`：Host 侧工作树状态、只读工作区/分支 Diff 与切换/新建工作树接口
- `client.js`：Composer 底部工作树栏、右侧「变更」只读 Tab、通用设置项与快捷键
- `cordis.patch.yml`：组合包挂载声明（`id: worktree-flow`）

## 安装步骤

1. 确认目标 profile（`web` 或 `desktop`）已启用官方 `@deepseek-ai/dsh-experimental-forge-bundle`，并先备份 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>/{package.json,cordis.patch.yml,cordis.yml,pnpm-lock.yaml}`。
2. 使用 DSH CLI 安装本地插件组合包：
   ```bash
   dsh plugin --profile <profile> add <本地 plugins/worktree-flow 目录路径>
   ```
   组合包通过 `dsh.bundle.patch` 自动挂载 Host 插件并通过 `dsh.client` 加载前端；请勿在 profile 的 `cordis.patch.yml` 中重复手动 `insert`。
3. 验证配置解析：
   - Web：`dsh --profile web --dump-config` 确认存在 `- id: worktree-flow` 且无重复条目。
   - Desktop：重启 **DeepSeek Harness** 桌面应用生效。
4. 重启 DSH Web 服务并刷新浏览器页面。

## 架构与接口说明

- **槽位与 UI 对齐**：
  - 活跃会话入口注册在 `conversation.composer.dock`（Composer 卡片正下方，向上弹出 portaled 菜单）；已移除旧版 `conversation.session.header.utilities` 顶部胶囊、重复的 `conversation.hero.options` 入口、`conversation.input.dock` 提示条与 `forge.changes.toolbar` 按钮。
  - 新会话自动隔离依托官方 `@deepseek-ai/dsh-client-ui-worktree` 的 hero 选项；配置项 `defaultWorktree`（默认 `true`，volatile）渲染在 `settings.general.item`。
  - 通过 `sidebarRightTabs` + `sidebar.right.pane.tab` 注册右侧栏「变更 / Changes」只读 Tab（`dsh-resource://worktree-flow-changes/<sessionId>`），并通过 `ctx.shortcuts.register` 注册快捷键 `worktreeFlow.open`（默认 `Cmd+Alt+T` / `Ctrl+Alt+T`）。
- **Host HTTP 接口**（均要求 `auth: 'required'` 且 `peer.principal.kind === 'owner'`）：
  - `GET /api/worktree-flow/status?sessionId=<id>`：返回主工作区、`.agents/worktrees` 工作树池、未提交计数（`staged` / `unstaged` / `untracked`）、相对主分支的 `ahead` / `behind`、关联会话与运行态。
  - `GET /api/worktree-flow/diff?sessionId=<id>&scope=uncommitted|unstaged|staged|branch`：只读读取 Diff（绝不执行 `git add`）。`uncommitted`（默认）返回当前工作区相对 `HEAD`（无提交时相对空树）的改动及未跟踪文件；`unstaged` / `staged` 分别对应未暂存与已暂存；`branch` 仅返回 `merge-base..HEAD` 的已提交差异与提交列表，与工作区改动严格分离。
  - `POST /api/worktree-flow/action`：在 `agent.runMaintenance(...)` 内执行，运行中返回 `409 session-running`；仅保留最小工作树切换/新建动作 `request`、`enter`、`exit`、`create`。
- **安全与鲁棒性**：
  - 未跟踪文件仅通过 `lstatSync` + `O_NOFOLLOW` + `fstatSync` 读取普通文件；符号链接绝不跟随读取目标内容（仅展示链接目标文本）；FIFO 等特殊文件安全跳过不阻塞；二进制与超大文件安全标记。
  - Unified diff 路径解析支持含空格、中文/Unicode、改名及包含 ` b/` 的目录路径。
  - 变更 Tab 监听 `window focus` / `visibilitychange`（节流防抖）并订阅 `uiSession:sessionStatus`，在 `running → idle` 边沿自动刷新状态与已打开的 Diff。

## 测试与验证

```bash
# Host/Client 单元测试（工作区 Diff、分支对比分离、symlink/FIFO 安全、特殊路径解析与运行态保护）
node --test plugins/worktree-flow/index.test.mjs

# 隔离 DSH_HOME 下的真实 DSH Web Chrome E2E（验证底部入口、Diff 分离与工作树切换）
node plugins/worktree-flow/e2e.mjs
```
