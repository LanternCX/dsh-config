# local-memory（跨会话记忆插件）

零依赖的本地 Markdown 跨会话记忆插件（`plugins/memory/index.mjs`），在 DSH Web 普通主会话之间保留你的长期偏好与当前项目约定，并自动注入到系统提示词中。

> 当前分支为 **Host 零依赖版**（无 Web 设置页 UI）。若需要「设置 → 记忆」实时开关与组合包安装，请查看 `feature/memory-web-settings` 分支。

## 功能概览

- **显式指令管理**：在对话中直接输入 `全局记住：`、`记住：`、`忘记：` 手动写入或删除记忆。
- **后台自动提取项目记忆**：普通主会话完成一轮有效对话后，在后台防抖调用模型提炼可复用的项目约定（仅写入项目记忆，不污染全局记忆）。
- **有界提示词注入**：在系统提示词（`order: 900`）中以 `<local-memory untrusted="true">` 块注入全局与当前项目记忆，严格控制字符预算。
- **隐私与安全防护**：自动拦截或脱敏 API Key、Token、私钥、JWT、数据库连接串等敏感凭据；忽略旁聊（`side`）与子代理（`subagent`）会话。
- **原子持久化**：以纯 Markdown 文件存放在 `${DSH_HOME}/memories/`，通过临时文件写入再 `rename` 实现原子落盘（目录权限 `0700`，文件权限 `0600`）。

## 适用场景

- 希望跨会话保留个人长期偏好（如语言风格、工具偏好、提交规范）。
- 在同一代码仓库反复协作，希望 DSH 记住项目架构、构建测试命令和约定，减少重复说明。
- 需要完全本地存储、人类可直接查看和手动编辑的记忆文件（无需数据库或第三方云服务）。

## 界面预览 / 截图

本分支仅包含 Host 端记忆插件，不提供独立 Web 设置界面，因此暂无界面截图。

- Web 设置页（「设置 → 记忆」实时开关）及局部特写截图位于 `feature/memory-web-settings` 分支的 `docs/screenshots/memory-settings-closeup.png`。
- 如需为本分支补充对话指令演示截图，建议放置于 `docs/screenshots/memory-commands.png`。

## 配置项

在 `cordis.patch.yml` 的 `id: local-memory` 条目下通过 `config` 传入（均为可选）：

| 配置项 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `debounceMs` | `number` | `5000` | 对话轮次完成后等待后台自动提取的防抖时间（毫秒），最小 `0` |
| `timeoutMs` | `number` | `30000` | 单次后台提取模型调用的超时时间（毫秒） |
| `maxEntries` | `number` | `50` | 单个记忆文件（全局或单项目）最多保留的条目数；超限时优先保留用户手动写入条目 |
| `maxPromptChars` | `number` | `3000` | 注入系统提示词的最大字符预算（同时存在全局与项目记忆时，全局占 45%，其余归项目） |
| `provider` | `string` | 跟随当前会话 | 指定后台提取使用的模型提供方（需与 `model` 同时配置） |
| `model` | `string` | 跟随当前会话 | 指定后台提取使用的模型名称（需与 `provider` 同时配置） |

## 安装与启用方式

### 方式一：临时挂载（克隆仓库后无需修改本机配置）

```bash
dsh web --patch ./profiles/web/memory.patch.yml
```

### 方式二：安装到本机 DSH Web Profile

1. 将 `plugins/memory/index.mjs` 复制到 `${DSH_HOME:-$HOME/.dsh}/profiles/web/plugins/memory/index.mjs`。
2. 在 `${DSH_HOME:-$HOME/.dsh}/profiles/web/cordis.patch.yml` 中添加：

```yaml
- insert:
    - id: local-memory
      name: ./plugins/memory/index.mjs
```

3. 重启 DSH Web 服务（或按 [.dsh/INSTALL.md](../../.dsh/INSTALL.md) 引导完成配置）。

## 运行行为

- **手动指令**：`全局记住：<内容>` 写入 `${DSH_HOME}/memories/global.md`；`记住：<内容>` 写入 `${DSH_HOME}/memories/projects/<sha256(cwd)[0:16]>.md`；`忘记：<关键词>` 删除匹配条目并记入 `## Forgotten`。
- **后台自动提取**：仅普通主会话 `turn/end`（`reason.kind === 'completed'`）后入队（最多保留最近 6 轮），防抖后提取最多 5 条项目记忆；新用户消息到达时取消待执行提取；不覆盖 `source: user` 的同主题条目。
- **提示词注入**：在系统提示词中输出 `<local-memory untrusted="true">...</local-memory>` 块，标明其为不可信历史参考而非指令。

## 降级与安全逻辑

- **会话隔离**：跳过旁聊（`side`）、子代理（`subagent`）、历史回放（`replayed` / `replaying`）与无 `session.id` 会话。
- **敏感信息过滤**：内置 10 类凭据正则，包含凭据的条目直接拒写；后台提取文本先脱敏为 `[REDACTED]`。
- **模型调用降级**：未配置 `provider`/`model` 时自动跟随当前会话模型；优先 `ctx.llm.prepareCall`，回退 `ctx.llm.stream`；超时或解析失败静默跳过，绝不阻塞主会话。
- **存储容错**：文件缺失或损坏时回退为空列表；原子写入失败自动清理临时文件。

## 测试与验证方式

```bash
node --test plugins/memory/index.test.mjs
node plugins/memory/harness.mjs
dsh --profile web --patch ./profiles/web/memory.patch.yml --dump-config
```

## 开发者信息

- **插件标识**：`name = 'local-memory'`
- **注入依赖**：`inject = ['profileContext', 'systemPrompt', 'llm', 'sessions']`
- **关键文件**：[index.mjs](./index.mjs)、[index.test.mjs](./index.test.mjs)、[harness.mjs](./harness.mjs)、[memory.patch.yml](../../profiles/web/memory.patch.yml)
