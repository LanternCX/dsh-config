# 安装工作树工作流插件（`dsh-plugin-worktree-flow`）

> 兼容版本：DSH `0.3.0-rc.5`（Web / Desktop，版本清单见 [`.dsh/compat.json`](../../.dsh/compat.json)），基于官方 `@deepseek-ai/dsh-experimental-forge-bundle`。安装前请先执行 `node .dsh/preflight.mjs --profile <profile>`，版本不匹配（如 `0.3.0-rc.4`）时立即中止，避免混装官方包。

## 运行文件

在线安装时，从 `https://raw.githubusercontent.com/LanternCX/dsh-config/main/plugins/worktree-flow/` 获取以下 4 个文件并保存到本机目录（如 `~/.dsh/plugins/worktree-flow/`）：

- `package.json`
- `index.mjs`
- `client.js`
- `cordis.patch.yml`

## 安装步骤

1. 确认目标 profile（`web` 或 `desktop`）已启用官方 `@deepseek-ai/dsh-experimental-forge-bundle`，并先备份 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>/{package.json,cordis.patch.yml,cordis.yml,pnpm-lock.yaml}`。
2. 使用 DSH CLI 安装本地插件组合包：
   ```bash
   dsh plugin --profile <profile> add <本地 plugins/worktree-flow 目录路径>
   ```
   组合包通过 `dsh.bundle.patch` 自动挂载 Host 插件（`id: worktree-flow`），并通过 `dsh.client` 自动加载 Web/Desktop 前端界面；请勿在 profile 的 `cordis.patch.yml` 中重复手动 `insert`。
3. 验证配置解析：
   - Web：`dsh --profile web --dump-config` 确认存在 `- id: worktree-flow` 且无重复条目。
   - Desktop：重启 **DeepSeek Harness** 桌面应用即可生效。
4. 重启 DSH Web 服务并刷新浏览器页面。

## 实现与接口说明

- **配置项**：Volatile Config `defaultWorktree`（默认 `true`），隐藏自动生成的插件设置页，改在「设置 → 通用设置」渲染原生 `Switch`。
- **Host HTTP 接口**（均要求 `auth: 'required'` 且 `peer.principal.kind === 'owner'`）：
  - `GET /api/worktree-flow/status?sessionId=<id>`：检查当前会话是否位于 Git 仓库，返回主工作区、`.agents/worktrees` 工作树池、脏文件统计（staged / unstaged / untracked）、领先/落后提交数、关联会话与运行态。
  - `POST /api/worktree-flow/action`：在 `agent.runMaintenance(...)` 内执行，运行中返回 `409 session-running`。支持 `request`（调用官方 `forgePanel.requestWorktree`）、`enter` / `exit` / `create`（复用官方 `ctx.worktrees`）、`commit`、`merge`（支持 `merge` 与 `apply` 模式，主目录 dirty 拦截，合并冲突自动 `git merge --abort`）、`cleanup`（dirty 或未合入提交返回 `confirm-required` 要求二次确认）。
- **Client UI 与协作**：
  - 复用官方 `WorktreeToggle`、`WorktreeProgress`、`ChangesTab`（`dsh-resource://forge-changes/<session>/local`）及 PR 创建草稿流程，不重复实现 Diff / PR 界面。
  - 注册原生快捷键 `worktreeFlow.open`（默认 `Cmd+Alt+T` / `Ctrl+Alt+T`，避开 Chrome 与 DSH 保留键），并与 `command-palette`、`keymap-presets` 无缝联动。

## 测试验证

```bash
node --test plugins/worktree-flow/index.test.mjs
node plugins/worktree-flow/e2e.mjs
```
