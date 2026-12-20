# message-edit-rewind（消息编辑与回退插件）

面向 DSH Web 的 Host + Client 组合包插件（`dsh-plugin-message-edit-rewind`），支持在任意已持久化用户消息处直接**编辑重发**或**从此消息分叉（回退）**，通过创建截断后的子会话实现安全、无损的对话分支与重跑。

## 功能概览

- **悬停快速编辑**：悬停在已发送的用户消息气泡上时，在原生「复制」按钮旁显示原生尺寸的编辑（铅笔）图标，完整保留 DSH 的悬停显隐与键盘焦点行为。
- **原生右键上下文菜单**：在已发送的用户消息上右键（或按 `ContextMenu` / `Shift+F10`）弹出原生 DSH 菜单，提供「编辑消息」和「从此消息分叉」两项操作。
- **原位内联编辑器**：点击编辑后直接在原消息气泡位置展开内联输入框，支持 `Enter` 发送、`Shift+Enter` 换行、`Escape` 取消，并正确处理中文输入法（IME）组合输入状态。
- **Host 斜杠命令**：同时在 Host 端注册 `/rewind`、`/rewind list` 和 `/edit` 命令，支持在对话输入框中通过命令精确回退或编辑指定轮次。
- **通用设置实时开关**：在「设置 → 通用设置 → 交互与快捷键」注册原生「消息编辑与分叉」开关（`enabled`，默认开启，`volatile` 即时生效）。

## 适用场景

- 发现刚才的提问表达有误或遗漏条件，希望修改上一条或更早的用户消息并从该处重新生成回答，同时保留原对话历史不被破坏。
- 想在某一步探索不同实现方案，从历史某条用户消息处一键分叉出新会话进行对照实验。
- 偏好纯键盘/命令行操作时，直接输入 `/rewind list`、`/rewind -2` 或 `/edit #2 新的提示词` 精准回退。

## 界面预览

### 1. 悬停消息编辑按钮

![悬停编辑按钮局部特写](../../docs/screenshots/hover-edit-action-closeup.png)

*图：用户消息气泡下方操作区局部特写，悬停时在「复制」按钮旁展示原生样式的编辑（铅笔）图标。*

### 2. 原生右键上下文菜单

![消息右键菜单局部特写](../../docs/screenshots/context-menu-closeup.png)

*图：已发送用户消息右键菜单局部特写，提供「编辑消息」与「从此消息分叉」两项原生操作。*

### 3. 原位内联编辑器

![原位内联编辑器局部特写](../../docs/screenshots/inline-editor-closeup.png)

*图：原位内联编辑器局部特写，在原消息位置就地展开输入框及「取消」「发送」按钮。*

### 4. 编辑并重发后的分支会话

![编辑重发结果局部特写](../../docs/screenshots/message-edit-result-closeup.png)

*图：编辑并重发后的分支对话区域局部特写，展示「以上为继承的历史消息」分隔线、修改后的用户消息及重新生成的回答。*

> 提示：「设置 → 通用设置 → 交互与快捷键」中的「消息编辑与分叉」开关可在设置页中实时切换；如需单独展示设置开关截图，可后续补充至 `docs/screenshots/message-edit-settings.png`。

## 配置项

插件通过 `@deepseek-ai/schemastery`（不可用时回退内置零依赖 schema）导出 `Config`：

| 配置项 | 类型 | 默认值 | 动态生效 | 说明 |
|---|---|---|---|---|
| `enabled` | `boolean` | `true` | 是（volatile） | 总开关；关闭后立即隐藏 Web 端编辑/分叉入口并阻止 Host `/rewind`、`/edit` 命令执行 |

## 安装与启用方式

### 方式一：作为 DSH 组合包安装（推荐，含 Web 界面与 Host 命令）

```bash
dsh plugin --profile web add ./plugins/message-edit-rewind
```

或使用 `file:` 绝对路径：

```bash
dsh plugin --profile web add file:/path/to/plugins/message-edit-rewind
```

安装后，`plugins/message-edit-rewind/package.json` 会通过 `./cordis.patch.yml` 自动注册：

```yaml
- insert:
    - id: message-edit-rewind
      name: dsh-plugin-message-edit-rewind
```

对应 Profile 清单参考 [profiles/web/package.json](../../profiles/web/package.json)。

### 方式二：仅临时挂载 Host 插件（不含 Web 界面交互）

```bash
dsh web --patch ./profiles/web/message-edit-rewind.patch.yml
```

## 运行行为

### 1. Web 客户端交互

- **悬停编辑**：通过 `conversation.chat.user-actions` 插槽注册铅笔按钮，点击后展开原位编辑器。
- **右键菜单**：通过 `contextMenus` 为已持久化用户消息提供「编辑消息」与「从此消息分叉」。
- **原位编辑器**：通过 `conversation.chat.user.before` 替换目标消息气泡；取消时原样恢复气泡；发送失败时保留当前草稿并显示本地化错误提示。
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
# 运行单元测试（覆盖命令解析、边界计算、首条消息新建会话、volatile 开关与客户端交互）
node --test plugins/message-edit-rewind/index.test.mjs

# 验证 DSH Web 配置解析
dsh --profile web --dump-config
# 或临时补丁验证：
dsh --profile web --patch ./profiles/web/message-edit-rewind.patch.yml --dump-config
```

## 开发者信息

- **包名 / 插件标识**：`dsh-plugin-message-edit-rewind` / `name = 'message-edit-rewind'`
- **Host 注入与事件**：`inject = ['sessions']`（动态注入 `commands`、`settings`），触发 `message-edit-rewind/listed`、`message-edit-rewind/completed`、`message-edit-rewind/error` 事件
- **Client 插槽**：`conversation.chat.user-actions`、`conversation.chat.user.before`、`contextMenus`、`settings.general.group.interaction.item`
- **关键文件**：
  - [index.mjs](./index.mjs) —— Host 插件、命令解析、回退边界计算与 `sessionController` 调用
  - [client.js](./client.js) —— Web 悬停按钮、右键菜单、内联编辑器与设置开关
  - [package.json](./package.json) / [cordis.patch.yml](./cordis.patch.yml) —— 组合包清单与自动注册补丁
  - [index.test.mjs](./index.test.mjs) —— Node 内置测试套件
