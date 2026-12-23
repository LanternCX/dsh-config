# message-edit-rewind 安装与技术文档

面向 DSH Web 的 Host + Client 组合包插件（`dsh-plugin-message-edit-rewind`），支持在任意已持久化用户消息处直接**编辑重发**或**从此消息分叉（回退）**，通过创建截断后的子会话实现安全、无损的对话分支与重跑。功能说明见 [README.md](./README.md)。

## 安装与启用方式

> 兼容版本：DSH `0.3.0-rc.5`（Web / Desktop，版本清单见 [`.dsh/compat.json`](../../.dsh/compat.json)）。安装前必须先执行 `node .dsh/preflight.mjs --profile <profile>`（`<profile>` 为 `web` 或 `desktop`），版本不匹配或无法识别时立即中止，禁止执行 `dsh plugin add` 或修改目标 profile。通过后确认 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 存在并备份 `package.json`、`cordis.patch.yml` 及锁文件；不要停止当前 DSH 服务、改动未请求的另一端 profile、覆盖模型凭据或改变已有会话权限。

### 方式一：作为 DSH 组合包安装（推荐，含 Web 界面与 Host 命令）

**在线安装（无本地仓库时）**：

1. 以 `https://raw.githubusercontent.com/LanternCX/dsh-config/main/plugins/message-edit-rewind/` 为根，下载以下 4 个文件并保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/message-edit-rewind/`）：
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
- **分支与首条消息边界**：
  - **编辑消息**：在目标轮次之前分叉出普通子会话，自动提交修改后的文本，并切换到新子会话。
  - **从此消息分叉**：在目标轮次之前分叉出普通子会话并切换过去，不自动发送消息。
  - **首条用户消息边界**：若目标为会话中的第一条用户消息（此前无更早的用户轮次），不执行 `fork`，而是在同一工作区（及相同 `agentPreset`）创建全新空会话，避免继承残留的初始化或 inbox 状态。

### 2. Host 斜杠命令

| 命令 | 说明 |
|---|---|
| `/rewind list` | 列出当前会话中所有可回退的用户消息（`#1`、`#2`…）及其 `seq` 序号 |
| `/rewind` 或 `/rewind -1` | 回退到上一条用户消息之前并创建分支会话 |
| `/rewind <n>` | 回退到第 `n` 条（1-based）用户消息之前 |
| `/rewind -<k>` | 向前倒退 `k` 条用户消息 |
| `/edit <新文本>` | 编辑上一条用户消息并在新分支会话中重发 |
| `/edit #<n> <新文本>` | 编辑第 `n` 条用户消息并重发 |
| `/edit -<k> <新文本>` | 编辑倒数第 `k` 条用户消息并重发 |

## 降级与安全逻辑

- **公开 API 边界与无损设计**：DSH 公开 `sessionController` API 不支持原地篡改已有会话日志；本插件通过计算目标轮次之前的精确 `boundarySeq`（排除目标轮次的 `agent/inbox/spliced` 与 `turn/start` 事件）并调用 `sessionController.fork({ sessionId, atSeq })` 创建普通子会话，确保原会话历史完全无损。
- **实时禁用生效**：Host 端每次执行命令都会实时读取 `config.enabled`（volatile），关闭开关后立即拦截，无需重启服务；同时调用 `settings.configure({ auto: false }, ctx.fiber)` 隐藏重复的原始设置页。
- **会话与输入校验**：自动拒绝子代理会话（`origin.kind === 'subagent'`）、空编辑文本、越界轮次编号和非法命令格式，并返回结构化错误码（如 `target-not-found`、`empty-edit`、`controller-unavailable`、`fork-unavailable`、`create-unavailable`）。
- **失败保留草稿**：内联编辑提交失败时不会丢失用户已输入内容，直接在编辑器底部展示错误提示，便于修改后重试。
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
- **Host 注入与事件**：`inject = ['sessions']`（动态注入 `commands`、`settings`），触发 `message-edit-rewind/listed`、`message-edit-rewind/completed`、`message-edit-rewind/error` 事件
- **Client 插槽**：`conversation.chat.user-actions`、`conversation.chat.user.before`、`contextMenus`、`settings.general.group.interaction.item`
- **关键文件**：
  - [index.mjs](./index.mjs) —— Host 插件、命令解析、回退边界计算与 `sessionController` 调用
  - [client.js](./client.js) —— Web 悬停按钮、右键菜单、内联编辑器与设置开关
  - [package.json](./package.json) / [cordis.patch.yml](./cordis.patch.yml) —— 组合包清单与自动注册补丁
  - [index.test.mjs](./index.test.mjs) —— Node 内置测试套件
