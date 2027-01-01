# message-edit-rewind 安装与技术文档

面向 DSH Web 的 Host + Client 组合包插件（`dsh-plugin-message-edit-rewind`），支持在任意已持久化用户消息处**原位编辑/回退**（创建 `origin: 'rewind'` 替换会话并归档源会话），以及通过右键**从此消息分叉**创建普通独立分支。功能说明见 [README.md](./README.md)。

## 安装与启用方式

> 版本门禁：精确支持的上游 DSH 版本与适用 profile 以 [`.dsh/compat.json`](../../.dsh/compat.json) 和本插件 [`package.json`](./package.json) 的 `dshCompat` 为准（完整 tag 定位与跨端安装流程见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)）。安装前必须先执行 `node .dsh/preflight.mjs --profile <profile>`（`<profile>` 为 `web` 或 `desktop`），版本不匹配或无法识别时立即中止，禁止执行 `dsh plugin add` 或修改目标 profile。通过后确认 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 存在并备份 `package.json`、`cordis.patch.yml` 及锁文件；不要停止当前 DSH 服务、改动未请求的另一端 profile、覆盖模型凭据或改变已有会话权限。

### 方式一：作为 DSH 组合包安装（推荐，含 Web 界面与 Host 命令）

**在线安装（无本地仓库时）**：

1. 先按 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md) 定位并切换到匹配本机 DSH 版本的不可变 tag `<tag>`，再以 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/plugins/message-edit-rewind/` 为根，下载以下 4 个文件并保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/message-edit-rewind/`）：
   - `package.json`
   - `index.mjs`
   - `client.js`
   - `cordis.patch.yml`
2. 执行安装命令：

```bash
dsh plugin --profile web add "${DSH_HOME:-$HOME/.dsh}/plugins/message-edit-rewind"
```

**从已克隆仓库安装**：

```bash
dsh plugin --profile web add ./plugins/message-edit-rewind
```

或使用 `file:` 绝对路径：

```bash
dsh plugin --profile web add file:/path/to/plugins/message-edit-rewind
```

安装后，`plugins/message-edit-rewind/package.json` 通过 `dsh.bundle.patch`（`./cordis.patch.yml`）与 `dsh.client` 自动完成以下注册：
- 写入 `package.json` 依赖并将 `dsh-plugin-message-edit-rewind` 加入 `dsh.profile.bundles`；
- 加载时自动挂载 Host 插件（`id: message-edit-rewind`）与 Web 客户端交互组件（`client.js`）：

```yaml
- insert:
    - id: message-edit-rewind
      name: dsh-plugin-message-edit-rewind
```

> 注意：不要再在本机 `${DSH_HOME:-$HOME/.dsh}/profiles/web/cordis.patch.yml` 中手动 `insert` `id: message-edit-rewind`，否则会与组合包自带的 `cordis.patch.yml` 重复挂载；若此前存在旧的手动条目，请先移除。

### 方式二：仅临时挂载 Host 插件（不修改 Profile，不含 Web 界面交互）

```bash
dsh web --patch ./profiles/web/message-edit-rewind.patch.yml
```

## 配置项

插件通过 `@deepseek-ai/schemastery`（不可用时回退内置零依赖 schema）导出 `Config`：

| 配置项 | 类型 | 默认值 | 动态生效 | 说明 |
|---|---|---|---|---|
| `enabled` | `boolean` | `true` | 是（volatile） | 总开关；关闭后立即隐藏 Web 端编辑/分叉入口并阻止 Host `/rewind`、`/edit` 命令执行 |

## 运行行为

### 1. Web 客户端交互

- **悬停编辑**：通过 `conversation.chat.user-actions` 插槽注册铅笔按钮，完整保留 DSH 原生悬停显隐与键盘焦点行为，点击后展开原位编辑器。
- **右键菜单**：通过 `contextMenus` 为已持久化用户消息提供「编辑消息」与「从此消息分叉」（支持右键及 `ContextMenu` / `Shift+F10`）。
- **原位编辑器**：通过 `conversation.chat.user.before` 替换目标消息气泡；支持 `Enter` 发送、`Shift+Enter` 换行、`Escape` 取消，并正确处理中文输入法（IME）组合输入；取消时原样恢复气泡；发送失败时保留当前草稿并显示本地化错误提示。
- **通用设置开关**：通过 `settings.general.group.interaction.item` 在「设置 → 通用设置 → 交互与快捷键」注册「消息编辑与分叉」实时开关。
- **原位回退与独立分叉**：
  - **编辑消息**：Web 端通过 owner-only `/message-edit-rewind` RPC 调用 Host 创建 `origin: 'rewind'` 替换会话（保留原标题、工作区位置、置顶状态与模型选择，不显示“以上为继承的历史消息”分隔线），向新会话提交修改后的文本并确认接收后再归档源会话，最后立即切换到新会话。
  - **从此消息分叉**：继续走普通独立分叉路径（`uiWorkspace.forkSession` / `sessions.fork`），保留源会话在活跃侧栏中不归档，也不自动发送消息。
  - **首条用户消息边界**：编辑或回退会话中的第一条用户消息时，因无更早的已完成轮次，Host 通过 `agents.create` 创建带有 `origin: 'rewind'` 与 `parentSession` 的空会话并挂载到原工作区，同样继承标题、位置、置顶、预设与可用模型选择并归档源会话；右键「从此消息分叉」则在原工作区创建普通新会话且不归档源会话。

### 2. Host 斜杠命令

| 命令 | 说明 |
|---|---|
| `/rewind list` | 列出当前会话中所有可回退的用户消息（`#1`、`#2`…）及其 `seq` 序号 |
| `/rewind` 或 `/rewind -1` | 原位回退到上一条用户消息之前（创建 `origin: 'rewind'` 替换会话并归档源会话） |
| `/rewind <n>` | 原位回退到第 `n` 条（1-based）用户消息之前 |
| `/rewind -<k>` | 原位向前倒退 `k` 条用户消息 |
| `/edit <新文本>` | 原位编辑上一条用户消息并在替换会话中重发（`recordInput: false`，避免旧会话重复记录文本） |
| `/edit #<n> <新文本>` | 原位编辑第 `n` 条用户消息并重发 |
| `/edit -<k> <新文本>` | 原位编辑倒数第 `k` 条用户消息并重发 |

Web 客户端通过 `commandUi` 监听 `command/executed`，在 `/rewind`、`/edit` 成功返回新会话 ID 后自动导航到替换会话（`/rewind list` 不触发跳转）。

## 降级与安全逻辑

- **公开 API 边界与无损设计**：DSH 公开 API 不支持原地篡改已有会话日志。非首条消息回退通过计算目标轮次之前的精确 `boundarySeq`（排除目标轮次的 `agent/inbox/spliced` 与 `turn/start` 事件）并调用公开的 `sessionController.forkSession(sessionId, plan)` 传入 `meta: { origin: 'rewind', parentSession }`；首条消息回退调用 `agents.create` 并写入同样 header meta。新会话继承标题（`sessionTitle.rename`）、工作区位置（`workspace.insertSessionBefore`）、置顶（`workspaceRegistry.pinSession`）与可用模型选择（经 `llm.resolveCallConfig` 校验）。编辑流程先向新会话提交 prompt，成功后再归档源会话；任一步失败均回滚归档新会话（`stopActivity: true`），保持源会话活跃且保留用户草稿。
- **实时禁用生效**：Host 端每次执行命令或 RPC 都会实时读取 `config.enabled`（volatile），关闭开关后立即拦截，无需重启服务；同时调用 `settings.configure({ auto: false }, ctx.fiber)` 隐藏重复的原始设置页。
- **鉴权、并发与输入校验**：
  - `/message-edit-rewind` RPC 默认拒绝非 owner 请求（`peer?.principal?.kind !== 'owner'` 一律返回 `forbidden`）；
  - Host 侧对同一源 `sessionId` 做轻量 in-flight 互斥，并发第二个编辑/回退请求立即返回 `submitting`；
  - `workspaceRegistry.archiveSession` 不可用时在创建子会话前快速失败（`archive-unavailable`），避免残留并列活跃会话；
  - 自动拒绝运行中会话（`session-running`）、子代理会话（`subagent-unsupported`）、空编辑文本（`empty-edit`）、越界轮次编号（`target-not-found`）和非法命令格式。
- **失败保留草稿**：内联编辑提交失败时不会丢失用户已输入内容，直接在编辑器底部展示本地化错误提示，便于修改后重试。
- **零依赖 Schema 降级**：在缺少 `@deepseek-ai/schemastery` 的独立环境（如单元测试/CI）中自动回退内置 `createFallbackConfigSchema()`。

## 测试与验证方式

```bash
# 验证 DSH Web 配置解析（确认 id: message-edit-rewind 已解析且未重复挂载）
dsh --profile web --dump-config

# 或临时补丁验证：
dsh --profile web --patch ./profiles/web/message-edit-rewind.patch.yml --dump-config

# 在本地仓库运行单元测试（覆盖命令解析、边界计算、首条消息新建会话、volatile 开关与客户端交互）
node --test plugins/message-edit-rewind/index.test.mjs
```

若未热加载，提示用户在任务结束后重启 DSH Web。配置解析失败时恢复修改前的备份并说明原因。

## 开发者信息

- **包名 / 插件标识**：`dsh-plugin-message-edit-rewind` / `name = 'message-edit-rewind'`
- **Host 注入与事件**：`inject = ['sessions']`（动态注入 `commands`、`settings`、`connection`、`webServer`），触发 `message-edit-rewind/listed`、`message-edit-rewind/completed`、`message-edit-rewind/error` 事件
- **Client 插槽与服务**：`conversation.chat.user-actions`、`conversation.chat.user.before`、`contextMenus`、`settings.general.group.interaction.item`；通过 `connection` 调用 `/message-edit-rewind` RPC，通过 `commandUi` 监听 `command/executed`
- **关键文件**：
  - [index.mjs](./index.mjs) —— Host 插件、命令解析、回退边界计算、`origin: 'rewind'` 替换会话编排、源会话归档与 `/message-edit-rewind` RPC
  - [client.js](./client.js) —— Web 悬停按钮、右键菜单、内联编辑器、RPC 编辑提交、普通分叉路径、`command/executed` 导航与设置开关
  - [package.json](./package.json) / [cordis.patch.yml](./cordis.patch.yml) —— 组合包清单与自动注册补丁
  - [index.test.mjs](./index.test.mjs) —— Node 内置测试套件
