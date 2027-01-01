# force-interrupt 安装与技术文档

面向 DSH Web 的极简 Host-only 强制打断插件组合包（`dsh-plugin-force-interrupt`）。不新增前端 UI，直接将现有「插话」（`mode: 'steer'` / `delivery: 'steer'`）升级为真正的硬打断：先中止当前运行中的 turn，等待收尾后立即以新 turn 处理新消息；「排队」（`queue`）模式与空闲发送保持原行为不变。

功能概览见 [README.md](./README.md)。

## 安装与启用方式

> 版本门禁：精确支持的上游 DSH 版本与适用 profile 以 [`.dsh/compat.json`](../../.dsh/compat.json) 和本插件 [`package.json`](./package.json) 的 `dshCompat` 为准（完整 tag 定位与跨端安装流程见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)）。安装前必须先执行 `node .dsh/preflight.mjs --profile <profile>`（`<profile>` 为 `web` 或 `desktop`），版本不匹配或无法识别时立即中止，禁止执行 `dsh plugin add` 或修改目标 profile。通过后确认 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 存在并备份 `package.json`、`cordis.patch.yml` 及锁文件；不要改动未请求的另一端 profile、覆盖模型凭据或改变已有会话权限。

### 方式一：作为 DSH 组合包安装（推荐）

**在线安装（无本地仓库时）**：

1. 先按 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md) 定位并切换到匹配本机 DSH 版本的不可变 tag `<tag>`，再以 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/plugins/force-interrupt/` 为根，下载以下 3 个文件并保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/force-interrupt/`）：
   - `package.json`
   - `index.mjs`
   - `cordis.patch.yml`
2. 执行安装命令：

```bash
dsh plugin --profile web add "${DSH_HOME:-$HOME/.dsh}/plugins/force-interrupt"
```

**从已克隆仓库安装**：

```bash
dsh plugin --profile web add ./plugins/force-interrupt
```

安装后，`plugins/force-interrupt/package.json` 通过 `dsh.bundle.patch`（`./cordis.patch.yml`）自动写入依赖、加入 `dsh.profile.bundles`，并在加载时挂载 Host 插件（`id: force-interrupt`）。

> 注意：不要再在本机 `${DSH_HOME:-$HOME/.dsh}/profiles/web/cordis.patch.yml` 中手动 `insert` `id: force-interrupt`，否则会与组合包自带的 `cordis.patch.yml` 重复挂载；若此前存在旧的手动条目，请先移除。对应 Profile 清单参考 [profiles/web/package.json](../../profiles/web/package.json)。

### 方式二：临时挂载测试（不修改本机 Profile）

```bash
dsh --profile web --patch ./profiles/web/force-interrupt.patch.yml --no-open
```

## 配置项

插件通过 `@deepseek-ai/schemastery`（不可用时回退内置零依赖 schema）导出 `Config`，并调用 `settings.configure({ auto: false }, ctx.fiber)` 隐藏自动生成的原始设置页：

| 配置项 | 类型 | 默认值 | 动态生效 | 说明 |
|---|---|---|---|---|
| `enabled` | `boolean` | `true` | 是（volatile） | 是否启用插话硬打断 |
| `waitIdleTimeoutMs` | `natural` | `5000` | 是（volatile） | 调用 `agent.cancel` 后等待旧 turn 收尾的最大毫秒数（高于本地 Bash 默认 3s `SIGTERM→SIGKILL` 宽限期） |

## 架构与实现细节

### 1. 拦截点与卸载还原

- `dsh-api-gateway` 在每次 RPC 调用时通过 `Reflect.get(callReceiver, implementation)` 动态查找目标方法。
- 插件在 Host 侧安全包装 `ctx.sessionController.prompt`（并在 `subagents` 服务可用时包装 `ctx.subagents.prompt`），且通过 `ctx.effect` 在 Cordis 卸载/重载时完整恢复原方法（区分自有属性与原型链继承）。
- **刻意避开 `agent/inbox/inserted` / `session/event` 回调重入**：`ReactLoopAgent.send()` 在 `inbox.splice` 之前捕获 `wakingAfterAbort`，若在 splice 回调内重入 `cancel()` 会导致 `wakeRequested` 为 `false`、新消息滞留 inbox 不再唤醒。

### 2. 打断与交接流程

当且仅当满足：`enabled === true`、`mode === 'steer'`（或 `delivery === 'steer'`）、`content.length > 0`（排除空重试）、目标 `agent` 存在且 `agent.status === 'running'`、且归属校验合法（普通/side 会话走 `sessionController.prompt`，仅 `mode === 'continuable'` 的 subagent 走 `subagents.prompt`）：

1. 按 `sessionId` 串行化并发打断请求，并用有界 `handledRequestIds` 避免同 `requestId` 重试重复打断。
2. 调用 `agent.cancel({ kind: 'user' }, { keepInbox: true })` 立即中止当前 LLM 流或工具执行（保留已有排队消息）。
3. 调用 `waitForAgentIdle(agent, waitIdleTimeoutMs, signal)` 等待 `agent.whenIdle()` 收敛或超时。
4. 若旧 turn 已收敛到 `idle` 且 `inbox.nextTurn` 已有排队消息，通过 `agent.runMaintenance()` 原子执行原 `prompt()` 并将新插入消息移至 `next-turn[0]`，确保新 turn 只消费本次打断消息，原有队列完整保留在后续 turn。
5. 若等待超时（例如外部工具忽略 `AbortSignal`），`phase.abort.signal.aborted` 已为 `true`，原 `prompt()` 会触发 `ReactLoopAgent` 内建的 `wakingAfterAbort` 锁存，待旧 turn 最终结束时自动唤醒新 turn，不丢失消息。

### 3. 已知限制与边界

- **不可中止工具**：`dsh-tools/batch.ts` 会 drain 已启动的工具；若某工具忽略 `AbortSignal`，新 turn 需等该工具返回后启动。
- **极早 `preStep` 阶段打断**：若在旧 turn 尚未落盘 `step/start`（系统提示词组装阶段）的极短窗口内打断，`ReactLoopAgent` 的 `returnClaims()` 会把旧 turn 未进入 step 的消息退回 `next-turn` 队首；此时新消息仍优先在下一 turn 执行，被退回的旧消息会留在队列中随后执行。
- **非官方拦截钩子**：在 DSH 未提供官方 `session/pre-prompt` waterfall 钩子的前提下，本插件采用运行时包装 `sessionController.prompt` / `subagents.prompt`；升级上游 DSH 版本后需重新运行测试验证。

## 验证与卸载

1. 配置解析检查：

```bash
dsh --profile web --dump-config | grep -A 3 force-interrupt
```

2. 运行单元测试（含真实状态机语义测试）：

```bash
node --test plugins/force-interrupt/index.test.mjs
```

3. 卸载（如需回滚）：

```bash
dsh plugin --profile web remove dsh-plugin-force-interrupt
```
