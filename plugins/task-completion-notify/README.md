# task-completion-notify（任务完成提醒插件）

面向 DSH Web 普通主会话的任务完成提醒组合包（`dsh-plugin-task-completion-notify`）。在「设置 → 通用设置 → 通知」提供与 Codex 对齐的单个「任务完成提醒」选择器，内置 macOS 与 Windows 跨平台原生通知提供程序（无需用户手工安装 `terminal-notifier` 等第三方工具），并支持浏览器通知与页内 Toast 自动分层降级及多标签页去重。

## 功能概览

- **统一通知策略选择器**：在「通用设置 → 通知」提供「任务完成提醒」下拉菜单，支持 **始终**（`always`）、**仅未聚焦时**（`unfocused`，默认）、**从不**（`never`），修改即时生效（`volatile`）。
- **插件内置跨平台原生通知（零外部工具依赖）**：
  - **macOS (`macos-dsh-notifier`)**：插件内置 Objective-C + Cocoa (`NSUserNotificationCenter`) 源码与 `Info.plist` 模板，自动编译打包为带 DSH `icon.icns` 的 `DeepSeek Harness Notifier.app`，完成 ad-hoc 签名并通过 `lsregister` 注册；支持带回执（ack）的即时返回、点击跳转会话 URL（含常驻窗口内与退出后由通知中心重新拉起两种路径），并限制后台滞留进程数量避免堆积。
  - **Windows (`windows-dsh-toast`)**：插件内置 PowerShell 脚本，自动在当前用户空间（无需管理员权限）注册插件自有 AppUserModelID（`DeepSeek.Harness.WebNotify`，含 HKCU 注册表项与带 `System.AppUserModel.ID` 的开始菜单快捷方式），使用 WinRT `ToastNotificationManager` 发送带 DSH 图标（`appLogoOverride` + AUMID 图标）与 `http(s)` 点击跳转的现代原生 Toast。
- **聚焦态页内 Toast**：在「始终」模式下，当前标签页聚焦时仅显示带 DSH `FishLogo` 与「查看」按钮的顶部页内 Toast，绝不重复弹出系统通知。
- **多标签页协调与去重**：通过同源 `localStorage` 聚焦租约与 Web Locks API（`navigator.locks.request`，无锁环境下自动回退 `localStorage` settle）实现按 `turn/end` 唯一标识的原子认领，多标签页打开时绝不重复提醒且不受隐藏标签页定时器节流影响。
- **精准会话过滤**：自动跳过旁聊（`side`）、子代理（`subagent`）、子会话（`child`）、后台/内部/定时/系统会话，以及出错或被中止的轮次。

## 界面预览

### 1. 通用设置 → 通知

![任务完成提醒设置项局部特写](../../docs/screenshots/notification-settings-closeup.png)

*图：DSH Web「设置 → 通用设置 → 通知」区域局部特写，展示「任务完成提醒」选择器（默认「仅未聚焦时」）。*

### 2. 页内任务完成 Toast 提示

![任务完成页内 Toast 提示局部特写](../../docs/screenshots/background-completion-toast-closeup.png)

*图：页面顶部任务完成 Toast 局部特写，展示 DSH 图标、完成摘要与可直达对应会话的「查看」按钮。*

## 自动安装、构建与注册机制

插件首次在本地 Host 启动（`apply(ctx)`）或收到本地 `GET /api/task-completion-notify/capabilities` 请求时，会自动且幂等地执行当前平台的初始化流程（SSH/远程 Host 会话自动跳过，不会在远端机器构建或注册）：

### macOS（`macos-dsh-notifier`）

- **打包产物目录**：`${DSH_HOME:-~/.dsh}/runtime/task-completion-notify/DeepSeek Harness Notifier.app`
- **构建步骤**：
  1. 按平台候选路径探测已安装的 DSH 应用图标（优先 `icon.icns`，其次 `icon.png` / 前端图标；支持通过 `DSH_APP_PATH` 指定自定义安装位置）：
     - `/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns`
     - `~/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns`
  2. 使用插件内置的 [native/macos/Info.plist.template](./native/macos/Info.plist.template) 生成 `Contents/Info.plist`（Bundle ID：`com.lanterncx.dsh.notifier`，`LSUIElement=true`，`NSUserNotificationAlertStyle=banner`）。
  3. 调用系统 `/usr/bin/clang -fobjc-arc -framework Cocoa` 编译 [native/macos/dsh-notifier.m](./native/macos/dsh-notifier.m)。
  4. 执行最佳努力 ad-hoc `codesign` 与 `/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f` 注册。
  5. 写入 `Contents/Resources/manifest.json` 缓存摘要（基于源码、plist、图标元数据与架构的 SHA-256），后续启动命中缓存直接跳过重编。
- **权限与投递确认**：若首次发送后未在屏幕右上角看到横幅，请检查 macOS「系统设置 → 通知 → DeepSeek Harness」，确认已开启允许通知且样式为「横幅」或「提醒」，并关闭勿扰/专注模式拦截。helper 会按本次通知唯一 `identifier` 确认是否真正进入 `deliveredNotifications`（最多 1.25 秒轮询）；若仍未确认，则返回 `ok: false`（`delivery-not-confirmed`），Node 端拒收并触发降级；同时支持 `--clear-delivered` / `--remove <id>` 用于清理测试残留通知。
- **进程生命周期**：每次发送后 helper 在确认投递（`found: true`）后立即向 stdout 输出单行 JSON ack，Node 端收到 ack 后立刻 `unref()` 释放等待；带点击链接的 helper 仅在短窗口（默认 20 秒，最多保留 4 个并发滞留进程）内监听即时点击，退出后通知中心仍可通过持久化 `userInfo.openUrl` 重新拉起 `.app` 打开目标会话。

### Windows（`windows-dsh-toast`）

- **注册状态缓存**：`${DSH_HOME:-~/.dsh}/runtime/task-completion-notify/windows-registration.json`
- **注册步骤**（[native/windows/register-aumid.ps1](./native/windows/register-aumid.ps1)）：
  1. 按用途分别探测已安装的 DSH 图标（支持 `DSH_APP_PATH`、`%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\`、`%ProgramFiles%\DeepSeek Harness\resources\`、`%ProgramFiles(x86)%\DeepSeek Harness\resources\` 及 Web 前端图标）：
     - 快捷方式与 AUMID 注册优先使用 `app.ico`（缺失时再回退 `.png`）；
     - WinRT Toast `appLogoOverride` 优先使用 `icon.png`（缺失时再回退前端 `.png` 或 `.ico`）。
  2. 在 `HKCU:\Software\Classes\AppUserModelId\DeepSeek.Harness.WebNotify` 写入 `DisplayName`、`IconUri` 与 `IconBackgroundColor`（纯用户态，无需管理员权限）。
  3. 在 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\DeepSeek Harness Notifier.lnk` 创建/更新开始菜单快捷方式，并通过 `IPropertyStore` 写入 `System.AppUserModel.ID = DeepSeek.Harness.WebNotify`。仅当注册表与快捷方式 AUMID 均写入成功（`registryOk && shortcutAumidSet`）时才标记 `registered: true` 并缓存；否则保持 `degraded` 状态并保留诊断错误。
  4. 通过 [native/windows/send-toast.ps1](./native/windows/send-toast.ps1) 发送 WinRT Toast，所有动态文本均经环境变量传参并以 XML `CreateTextNode` 构造，防命令与 XML 注入。
- **权限说明**：请在 Windows「设置 → 系统 → 通知」中确认已开启系统通知及「DeepSeek Harness」的通知权限，并确认「专注助手 / 勿扰模式」未屏蔽弹窗。

## 配置项与环境变量

插件导出 `Config`（兼容 `@deepseek-ai/schemastery` 及无依赖回退 schema）：

| 配置项 | 类型 | 默认值 | 动态生效 | 说明 |
|---|---|---|---|---|
| `policy` | `'always' \| 'unfocused' \| 'never'` | `'unfocused'` | 是（volatile） | `always`：聚焦时显示页内 Toast，未聚焦时发送系统通知；`unfocused`：仅未聚焦时发送系统通知；`never`：完全关闭提醒 |

Host 端可选环境变量：

- `DSH_APP_PATH`：自定义已安装 DSH 应用目录（用于探测原生通知图标）。
- `DSH_REMOTE_HOST=1`（或 `true`）及 `SSH_CONNECTION` / `SSH_CLIENT` / `SSH_TTY`：自动识别为远程会话，跳过本地构建/注册且不触发远程 Host 弹窗。

## 安装与启用方式

### 方式一：作为 DSH 组合包安装（推荐）

```bash
dsh plugin --profile web add ./plugins/task-completion-notify
```

安装后由 `plugins/task-completion-notify/package.json` 的 `dsh.bundle.patch`（`./cordis.patch.yml`）自动挂载，无需在 `profiles/web/cordis.patch.yml` 中重复 `insert`。

### 方式二：临时挂载 Host 补丁（不修改本机 Profile）

```bash
dsh web --patch ./profiles/web/memory.patch.yml --patch ./profiles/web/task-completion-notify.patch.yml
```

## 能力诊断与分层降级

本地 loopback 且通过 owner 鉴权访问 `GET /api/task-completion-notify/capabilities` 可查看实时能力与诊断状态（不暴露本机绝对文件路径）：

- `preferredProvider`：`macos-dsh-notifier`（macOS）或 `windows-dsh-toast`（Windows）
- `hasDshIcon` / `iconSource`：是否检测到 DSH 图标及来源（`dsh-app-icns` / `dsh-app-png` / `dsh-app-ico` / `web-frontend-icon`）
- `diagnostics`：包含 `state`（`ready` / `degraded` / `unavailable` / `skipped` / `disabled`）、`providerId`、`pluginOwned`、`built`、`registered`、`fallbackActive`、`reason`、`error`

未聚焦时的严格分层与降级顺序：

1. **Desktop（`desktop`）**：使用 Desktop 原生 `Notification`，绝不调用 Host HTTP 接口。
2. **本地 Web（`local-web`）**：
   - 优先调用 `POST /api/task-completion-notify/send` 走插件内置提供程序（macOS `macos-dsh-notifier`；Windows `windows-dsh-toast`）。
   - 仅当内置提供程序无法构建/注册或执行失败时，才降级到平台应急回退（macOS `macos-osascript`；Windows `windows-winforms-balloon`），并在返回体中标记 `fallbackUsed: true` 与 `fallbackReason`。
   - 若 Host 原生通知整体不可用或失败，前端自动降级到带 DSH 图标的浏览器 `Notification` API，无权限时再降级到页内 Toast。
3. **远程 Web / 纯远程（`remote-web` / `pure-remote`）**：绝不触发远程服务器本地弹窗，仅走浏览器 `Notification`（或可选本机 loopback 助手）→ 页内 Toast。

## 测试与验证方式

```bash
# 运行本插件完整单元测试（覆盖策略、跨标签去重、macOS/Windows 内置构建注册、HTTP 安全与降级）
node --test plugins/task-completion-notify/index.test.mjs

# 运行仓库全部插件单元测试
node --test plugins/*/*.test.mjs

# 验证 DSH Web 配置解析
dsh --profile web --dump-config
```

## 开发者信息

- **包名 / 插件标识**：`dsh-plugin-task-completion-notify` / `name = 'task-completion-notify'`
- **Host 接口**：`GET /api/task-completion-notify/capabilities`、`POST /api/task-completion-notify/send`（强制 `auth: 'required'`、`owner` 身份与 `loopback` 来源）
- **关键文件**：
  - [index.mjs](./index.mjs) —— Host 入口、volatile `Config`、启动自动初始化与 `webServer` 路由注册
  - [client.js](./client.js) —— Web 客户端设置 UI、聚焦追踪、多标签去重、场景分发与 Toast
  - [native/macos/dsh-notifier.m](./native/macos/dsh-notifier.m) / [native/macos/Info.plist.template](./native/macos/Info.plist.template) —— macOS 插件内置原生通知源码与 Bundle 模板
  - [native/windows/register-aumid.ps1](./native/windows/register-aumid.ps1) / [native/windows/send-toast.ps1](./native/windows/send-toast.ps1) / [native/windows/send-balloon.ps1](./native/windows/send-balloon.ps1) —— Windows 插件内置 AUMID 注册与 WinRT Toast 脚本
  - [native/adapters/macos.mjs](./native/adapters/macos.mjs) / [native/adapters/windows.mjs](./native/adapters/windows.mjs) —— 平台构建、注册、探测与发送适配器
  - [native/protocol.mjs](./native/protocol.mjs)、[native/capabilities.mjs](./native/capabilities.mjs)、[native/dispatcher.mjs](./native/dispatcher.mjs)、[native/http.mjs](./native/http.mjs) —— 协议、诊断与 HTTP 处理器
  - [index.test.mjs](./index.test.mjs) —— Node 内置测试套件
