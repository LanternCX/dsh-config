# task-completion-notify（任务完成提醒插件）

面向 DSH Web 普通主会话的任务完成提醒组合包（`dsh-plugin-task-completion-notify`）。在「设置 → 通用设置 → 通知」提供与 Codex 对齐的单个「任务完成提醒」选择器，支持本机原生系统通知、浏览器通知与页内 Toast 自动分层降级，并内置多标签页去重。

## 功能概览

- **统一通知策略选择器**：在「通用设置 → 通知」中提供「任务完成提醒」下拉菜单，支持三个选项：**始终**（`always`）、**仅未聚焦时**（`unfocused`，默认）、**从不**（`never`），修改即时生效（`volatile`）。
- **四层场景与本机原生通知**：本地 Web 场景下优先通过 Host 端本机适配器发送 macOS / Windows 原生系统通知；未可用时自动降级到带 DSH 图标的浏览器 `Notification` API，再降级到页内 Toast。
- **聚焦态页内 Toast**：在「始终」模式下，若当前标签页已聚焦，则显示带 DSH 图标的顶部页内 Toast（含「查看」按钮可直接跳转对应会话），绝不重复弹出系统通知。
- **多标签页协调与去重**：基于同源 `localStorage` 实现聚焦租约（focus lease）与按 `turn/end` 唯一标识的抢占认领（claim），多个 DSH 标签页同时打开时绝不重复提醒。
- **精准会话过滤**：自动跳过旁聊（`side`）、子代理（`subagent`）、子会话（`child`）、后台/内部/定时/系统会话，以及被中止或出错的轮次。

## 适用场景

- 发起耗时较长的编码、分析或测试任务后切去其他窗口，希望任务完成时第一时间收到系统提醒并一键回到对应会话。
- 同时打开多个 DSH Web 标签页处理不同任务，希望只在真正需要时收到一次精准提醒，避免多标签页轰炸。
- 在本地 Mac/Windows、远程 Linux 服务器和 DSH Desktop 之间切换使用，希望通知行为自动适配且稳定可靠。

## 界面预览

### 1. 通用设置 → 通知

![任务完成提醒设置项局部特写](../../docs/screenshots/notification-settings-closeup.png)

*图：DSH Web「设置 → 通用设置 → 通知」区域局部特写，展示「任务完成提醒」选择器（默认「仅未聚焦时」）。*

### 2. 页内任务完成 Toast 提示

![任务完成页内 Toast 提示局部特写](../../docs/screenshots/background-completion-toast-closeup.png)

*图：页面顶部任务完成 Toast 局部特写，展示 DSH 图标、完成摘要与可直达对应会话的「查看」按钮。*

> 待补截图：macOS / Windows 本机原生系统通知弹窗截图尚未收录，后续可补充至 `docs/screenshots/task-completion-native-os.png`。

## 配置项

插件通过 `@deepseek-ai/schemastery`（无依赖环境下回退内置 schema）导出 `Config`：

| 配置项 | 类型 | 默认值 | 动态生效 | 说明 |
|---|---|---|---|---|
| `policy` | `'always' \| 'unfocused' \| 'never'` | `'unfocused'` | 是（volatile） | `always`：聚焦时显示页内 Toast，未聚焦时发送系统通知；`unfocused`：仅未聚焦时发送系统通知；`never`：完全关闭提醒 |

Host 端环境变量（影响本地原生通知探测）：

- `DSH_REMOTE_HOST=1`（或 `true`）以及 `SSH_CONNECTION` / `SSH_CLIENT` / `SSH_TTY`：自动识别为远程会话，不触发 Host 本机系统弹窗。

## 安装与启用方式

### 方式一：作为 DSH 组合包安装（推荐，含 Web 设置 UI 与通知逻辑）

```bash
dsh plugin --profile web add ./plugins/task-completion-notify
```

安装后，`plugins/task-completion-notify/package.json` 会通过 `./cordis.patch.yml` 自动注册：

```yaml
- insert:
    - id: task-completion-notify
      name: dsh-plugin-task-completion-notify
```

对应 Profile 清单参考 [profiles/web/package.json](../../profiles/web/package.json)。

### 方式二：临时挂载 Host 补丁（不修改本机 Profile）

```bash
dsh web --patch ./profiles/web/memory.patch.yml --patch ./profiles/web/task-completion-notify.patch.yml
```

## 运行行为

1. **策略与触发条件**：
   - 仅监听普通根会话的正常完成轮次（`turn/end` 且完成状态成功），自动忽略 `side`、`subagent`、`child`、`background`、`internal`、`cron`、`system` 等来源，以及出错或被中止的轮次。
   - 策略为 `never` 时完全静默。
   - 策略为 `unfocused` 且当前任意同源 DSH 标签页处于聚焦状态时，不发送通知。
   - 策略为 `always` 且标签页聚焦时，显示顶部页内 Toast（停留 4 秒，带「查看」跳转按钮）。
2. **未聚焦时的分层通道**：
   - **Desktop**（`desktop`）：使用 Desktop 原生 `Notification`，绝不调用本机 Host HTTP 接口。
   - **本地 Web**（`local-web`）：优先调用 `POST /api/task-completion-notify/send` 触发 macOS（`terminal-notifier` → `alerter` → `osascript`）或 Windows（WinRT Toast → WinForms `NotifyIcon`）本机原生通知；失败时回退浏览器 `Notification`（带 DSH 图标，点击聚焦窗口并跳转会话），无权限时回退页内 Toast。
   - **远程 Web / 纯远程**（`remote-web` / `pure-remote`）：绝不触发远程服务器本地弹窗，优先浏览器 `Notification`（或可选本机 loopback 助手），不可用时回退页内 Toast。
3. **设置项权限提示**：
   - 若浏览器通知权限为 `default`，设置项旁提供「允许浏览器通知」快捷按钮；若权限为 `denied` 或浏览器不支持，自动展示中英文降级说明，提示未聚焦时将改用页内提示。
4. **多标签页去重**：
   - 聚焦标签页通过 `dsh-tcn:focused-tab` 维护 15 秒租约（每 5 秒续期）；后台完成事件通过 `dsh-tcn:claim:<key>` 抢占认领（保留 10 分钟），确保多标签页不重复提醒。

## 降级与安全逻辑

- **权限与环境降级**：浏览器通知被拒绝或当前环境不支持 `Notification` API 时，自动无缝降级为页内 Toast，并在设置项下方显示明确提示。
- **Host 端点安全**：Host 端注册的 `GET /api/task-completion-notify/capabilities` 与 `POST /api/task-completion-notify/send` 均强制要求 `auth: 'required'`、`owner` 身份及 `loopback` 来源（校验 `socket.remoteAddress` 与反代头 `X-Forwarded-For` / `Forwarded`），拒绝任何远程或反代请求。
- **防注入与协议限制**：原生通知命令参数与文本均经过严格清洗与安全传参，点击链接仅允许 `http://` 和 `https://`；请求体限制在 16 KB 以内。
- **自动隐藏原始表单**：Host 端调用 `settings.configure({ auto: false }, ctx.fiber)`，避免出现重复的自动生成配置页面。

## 测试与验证方式

```bash
# 运行完整单元测试（覆盖策略配置、Host 路由安全、原生适配器与客户端行为）
node --test plugins/task-completion-notify/index.test.mjs

# 验证 DSH Web 配置解析
dsh --profile web --dump-config
```

## 开发者信息

- **包名 / 插件标识**：`dsh-plugin-task-completion-notify` / `name = 'task-completion-notify'`
- **Host 接口**：`GET /api/task-completion-notify/capabilities`、`POST /api/task-completion-notify/send`
- **关键文件**：
  - [index.mjs](./index.mjs) —— Host 入口、volatile `Config` 与 `webServer` 路由注册
  - [client.js](./client.js) —— Web 客户端设置 UI、聚焦追踪、多标签去重、场景分发与 Toast
  - [native/protocol.mjs](./native/protocol.mjs)、[native/capabilities.mjs](./native/capabilities.mjs)、[native/dispatcher.mjs](./native/dispatcher.mjs)、[native/http.mjs](./native/http.mjs) —— 本机通知协议与 HTTP 处理器
  - [native/adapters/macos.mjs](./native/adapters/macos.mjs) / [native/adapters/windows.mjs](./native/adapters/windows.mjs) —— macOS / Windows 适配器
  - [package.json](./package.json) / [cordis.patch.yml](./cordis.patch.yml) —— 组合包清单与自动补丁
  - [index.test.mjs](./index.test.mjs) —— Node 内置测试套件
