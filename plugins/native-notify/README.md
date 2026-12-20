# native-notify（本机系统通知分层插件）

零外部依赖的本机系统通知分层插件（`dsh-plugin-native-notify`），为 DSH Web 提供 macOS 与 Windows 原生系统通知能力，完整兼容 DSH Web 现有通知策略（`always` / `unfocused` / `never`）与 Web 降级链路，不破坏已有 `task-completion-notify` 代码。

## 功能概览

- **四层运行场景自动识别**：按 `desktop`、`local-web`、`remote-web`、`pure-remote` 自动选择最优通知通道，避免重复弹窗与远程误弹。
- **macOS / Windows 原生系统通知**：在本地 Web 场景下优先调用操作系统原生通知（自动探测 DSH 应用图标），体验接近桌面端。
- **零侵入式客户端桥接**：Web 客户端暴露 `window.__DSH_NATIVE_NOTIFY__`，供上层通知插件调用；Host 端刻意不直接订阅 `turn/end`，策略判定、焦点感知与多标签去重完全由客户端掌控。
- **严格安全边界**：Host 仅在 DSH 官方 `webServer` 上注册两个仅限 `owner` 且仅限 `loopback` 的接口，拒绝反向代理转发的远程请求，并对所有通知字段与点击链接做严格消毒。

## 适用场景

- 在本机浏览器中使用 DSH Web（`localhost` / `127.0.0.1` / `::1`），希望在浏览器未聚焦或系统屏蔽浏览器通知时仍能收到原生系统通知。
- 同时在本地开发机、SSH 远程服务器、DSH Desktop 之间切换，希望同一套通知逻辑在各环境下自动适配且不冲突。
- 为其他 DSH Web 插件提供统一的「本机原生 → 浏览器 Notification → 页内 Toast」分层通知基础能力。

## 界面预览 / 截图

本插件为底层分层通知桥接模块，不提供独立设置页面；当前仓库尚未包含 macOS / Windows 系统原生通知弹窗截图。

- 待补截图建议位置：
  - `docs/screenshots/native-notify-macos.png`（macOS 原生通知弹窗，带 DSH 图标）
  - `docs/screenshots/native-notify-windows.png`（Windows WinRT Toast 通知弹窗）

## 配置项

在 `cordis.patch.yml` 的 `id: native-notify` 条目下通过 `config` 配置（均为可选）：

| 配置项 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `mode` | `'auto' \| 'local' \| 'disabled'` | `'auto'` | `auto`：仅本地 macOS/Windows 桌面会话启用，检测到 SSH/远程会话自动关闭；`local`：只要存在 OS 适配器即强制启用；`disabled`：显式禁用本机原生通知 |
| `iconPath` | `string` | `''` | 自定义通知图标绝对路径；留空时自动按平台候选路径探测 DSH 图标 |
| `timeoutMs` | `number` | `5000` | 调用本机通知命令的超时时间（毫秒，范围 `500`–`30000`） |

环境变量：

- `DSH_REMOTE_HOST=1`（或 `true`）以及 `SSH_CONNECTION` / `SSH_CLIENT` / `SSH_TTY`：在 `mode: 'auto'` 下会识别为远程 Host 会话并自动关闭 Host 端本机通知。

## 安装与启用方式

### 方式一：临时挂载（推荐用于验证，无需修改本机配置）

```bash
dsh web --patch ./profiles/web/native-notify.patch.yml
```

### 方式二：作为 DSH 组合包安装到 Web Profile

```bash
dsh plugin --profile web add ./plugins/native-notify
```

安装后，`plugins/native-notify/package.json` 会通过 `./cordis.patch.yml` 自动插入：

```yaml
- insert:
    - id: native-notify
      name: dsh-plugin-native-notify
```

## 运行行为

### 1. 四层场景路由

| 场景 | 判定条件 | 通知通道优先级 | 防冲突机制 |
|---|---|---|---|
| **Desktop** (`desktop`) | DSH Desktop（Electron 壳：`dshDesktopBoot` / `dshPlatform` / `__DSH_DESKTOP__` / `Electron/` UA / `data-windows-titlebar`） | Desktop 原生 `Notification` → 页内 Toast | 绝不调用本机 Host 通知端点 |
| **本地 Web** (`local-web`) | 浏览器位于 loopback 且本机 Host 能力可用、无跨平台隧道失配、非远程 Host 会话 | Host 本机原生通知（macOS / Windows）→ 浏览器 `Notification`（带 DSH 图标）→ 页内 Toast | 服务端强校验 loopback + owner + 反代头；原生成功时不重复弹浏览器通知 |
| **远程 Web** (`remote-web`) | 非 loopback 访问远程 Host，或 SSH 隧道跨平台访问 | 可选本机 loopback 助手通道 → 浏览器 `Notification`（带 DSH 图标）→ 页内 Toast | 绝不触发远程服务器本地弹窗 |
| **纯远程** (`pure-remote`) | 无本机后端且无浏览器通知能力（如非安全上下文 / 无头远程） | 可选本机 loopback 助手通道 → 浏览器 `Notification`（若可用）→ 页内 Toast | 自动降级为页内 Toast，不报错 |

### 2. Host HTTP 接口

Host 端在 `webServer` 上注册两个需鉴权（`auth: 'required'`）的精确路由：

- `GET /api/native-notify/capabilities`：探测本机平台、可用适配器列表与是否具备 DSH 图标（对外剥离本机可执行文件路径与图标物理路径）。
- `POST /api/native-notify/send`：发送一条原生系统通知（仅接受 `application/json`，请求体上限 16 KB）。

### 3. 平台适配器与图标探测

- **macOS**：按 `terminal-notifier` → `alerter` → `/usr/bin/osascript` 顺序探测。检测到 `/Applications/DeepSeek Harness.app`（或用户目录对应路径）时优先通过 `-sender com.deepseek.dsh` 或 `-appIcon` 展示 DSH 图标；自动回退 `dsh-web-frontend` 内置图标。
- **Windows**：按 PowerShell WinRT `ToastNotificationManager`（支持 `<image placement="appLogoOverride">` 加载 DSH 图标）→ WinForms `NotifyIcon` 顺序探测。

## 降级与安全逻辑

- **多级通道降级**：Host 原生通知不可用或失败时，客户端自动降级到浏览器 `Notification` API；若无权限或不支持，再降级到调用方提供的页内 `showToast` 回调。
- **策略尊重**：`policy === 'never'` 直接不发送；页面聚焦且 `policy === 'unfocused'` 时静默跳过；页面聚焦且 `policy === 'always'` 时仅走页内 Toast，不弹系统通知。
- **反代与跨平台隧道防护**：服务端同时检查 `socket.remoteAddress`、`X-Forwarded-For` 与 `Forwarded` 头，拒绝经反向代理转发的远程请求；客户端对比浏览器平台与 Host 平台，若通过 SSH 端口转发跨平台访问（如 macOS 浏览器连 Linux/Windows 远程 Host）自动降级为 `remote-web`。
- **防命令注入与链接消毒**：macOS `osascript` 通过 `on run argv` 传参，Windows PowerShell 通过环境变量传入 `-EncodedCommand`，杜绝脚本注入；`url` 字段仅允许 `http://` 与 `https://`（拒绝 `file://`、`smb://` 等危险协议）；文本字段剥离控制字符并限制长度（标题/副标题 120 字符、正文 400 字符）。
- **零依赖 Schema 降级**：在无 `@deepseek-ai/schemastery` 的独立环境（如 CI）中自动回退内置 `normalizeConfig` 校验。

## 测试与验证方式

```bash
# 运行单元测试
node --test plugins/native-notify/index.test.mjs

# 运行独立能力探测与路由验证脚本（不弹窗）
node plugins/native-notify/harness.mjs

# 实际触发一条本机系统通知（仅本机手动测试用）
node plugins/native-notify/harness.mjs --live

# 验证 DSH 配置解析
dsh --profile web --patch ./profiles/web/native-notify.patch.yml --dump-config
```

## 开发者信息

- **包名 / 插件标识**：`dsh-plugin-native-notify` / `name = 'native-notify'`
- **客户端全局桥接**：`window.__DSH_NATIVE_NOTIFY__`（提供 `detectScenario`、`probeCapabilities`、`sendNative`、`notify`）
- **关键文件**：
  - [index.mjs](./index.mjs) —— Host 插件、Config schema 与 HTTP 路由
  - [client.js](./client.js) —— Web 客户端桥接与场景分发
  - [lib/protocol.mjs](./lib/protocol.mjs) —— 协议常量、字段清洗与 loopback 校验
  - [lib/capabilities.mjs](./lib/capabilities.mjs) —— 平台能力与 DSH 图标探测
  - [lib/dispatcher.mjs](./lib/dispatcher.mjs) —— 原生适配器调度器
  - [lib/router.mjs](./lib/router.mjs) —— 场景路由辅助模块
  - [lib/adapters/macos.mjs](./lib/adapters/macos.mjs) / [lib/adapters/windows.mjs](./lib/adapters/windows.mjs) —— 操作系统原生适配器
  - [index.test.mjs](./index.test.mjs) / [harness.mjs](./harness.mjs) —— 测试与验证脚本
