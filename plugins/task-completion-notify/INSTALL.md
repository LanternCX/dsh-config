# task-completion-notify 安装与技术文档

面向 DSH Web 普通主会话的任务完成提醒组合包（`dsh-plugin-task-completion-notify`）。在「设置 → 通用设置 → 通知」提供与 Codex 对齐的单个「任务完成提醒」选择器，内置 macOS 与 Windows 跨平台原生通知提供程序（零第三方通知工具依赖），并支持浏览器通知与页内 Toast 自动分层降级及多标签页去重。

功能概览与界面预览见 [README.md](./README.md)。

## 安装与启用方式

> 执行安装前请确认目标目录 `${DSH_HOME:-$HOME/.dsh}/profiles/web` 存在，并先备份其中的 `package.json`、`cordis.patch.yml` 及锁文件；不要停止当前 DSH 服务、改动 Desktop、覆盖模型凭据或改变已有会话权限。

### 方式一：作为 DSH 组合包安装（推荐，含 Host 接口与 Web 客户端）

**在线安装（无本地仓库时）**：

1. 以 `https://raw.githubusercontent.com/LanternCX/dsh-config/main/plugins/task-completion-notify/` 为根，按原有目录结构下载以下全部运行文件并保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/task-completion-notify/`）：
   - `package.json`
   - `index.mjs`
   - `client.js`
   - `cordis.patch.yml`
   - `native/protocol.mjs`
   - `native/capabilities.mjs`
   - `native/dispatcher.mjs`
   - `native/http.mjs`
   - `native/adapters/macos.mjs`
   - `native/adapters/windows.mjs`
   - `native/macos/dsh-notifier.m`
   - `native/macos/Info.plist.template`
   - `native/windows/register-aumid.ps1`
   - `native/windows/send-toast.ps1`
   - `native/windows/send-balloon.ps1`
2. 执行安装命令：

```bash
dsh plugin --profile web add "${DSH_HOME:-$HOME/.dsh}/plugins/task-completion-notify"
```

**从已克隆仓库安装**：

```bash
dsh plugin --profile web add ./plugins/task-completion-notify
```

安装后，`plugins/task-completion-notify/package.json` 通过 `dsh.bundle.patch`（`./cordis.patch.yml`）与 `dsh.client` 自动完成以下注册：
- 写入 `package.json` 依赖并将 `dsh-plugin-task-completion-notify` 加入 `dsh.profile.bundles`；
- 加载时自动挂载 Host 插件（`id: task-completion-notify`）与 Web 客户端（`client.js`）：

```yaml
- insert:
    - id: task-completion-notify
      name: dsh-plugin-task-completion-notify
```

> 注意：不要再在本机 `${DSH_HOME:-$HOME/.dsh}/profiles/web/cordis.patch.yml` 中手动 `insert` `id: task-completion-notify`，否则会与组合包自带的 `cordis.patch.yml` 重复挂载；若此前存在旧的手动条目，请先移除。对应 Profile 清单参考 [profiles/web/package.json](../../profiles/web/package.json)。

### 方式二：仅临时挂载 Host 插件（不修改本机 Profile，不含 Web 界面）

```bash
dsh web --patch ./profiles/web/task-completion-notify.patch.yml
```

## 配置项与环境变量

插件通过 `@deepseek-ai/schemastery`（不可用时回退内置零依赖 `createFallbackConfigSchema()`）导出 `Config`：

| 配置项 | 类型 | 默认值 | 动态生效 | 说明 |
|---|---|---|---|---|
| `policy` | `'always' \| 'unfocused' \| 'never'` | `'unfocused'` | 是（volatile） | `always`：聚焦时显示页内 Toast，未聚焦时发送系统通知；`unfocused`：仅未聚焦时发送系统通知；`never`：完全关闭提醒 |

Host 端可选环境变量：

| 环境变量 | 说明 |
|---|---|
| `DSH_APP_PATH` | 自定义已安装 DSH 应用目录，用于优先探测原生通知所需的 DSH 图标 |
| `DSH_HOME` | DSH 运行时根目录（默认 `$HOME/.dsh` 或 `%USERPROFILE%\.dsh`），原生通知产物与注册缓存写入其下的 `runtime/task-completion-notify/` |
| `DSH_REMOTE_HOST` | 设为 `1` 或 `true` 时标记为远程 Host 会话，跳过本地构建/注册并禁止远程端弹窗 |
| `SSH_CONNECTION` / `SSH_CLIENT` / `SSH_TTY` | 任意存在时自动识别为远程 SSH 会话，跳过本地构建/注册并禁止远程端弹窗 |

## 自动构建、注册与运行行为

插件首次在本地 Host 启动（`apply(ctx)`，除非显式传入 `autoProvision: false`）或收到本地 `GET /api/task-completion-notify/capabilities` 请求时，会自动且幂等地执行当前平台的初始化流程（SSH/远程 Host 会话自动跳过，不会在远端机器构建或注册）。

### 1. macOS 插件内置原生通知（`macos-dsh-notifier`）

- **打包产物目录**：`${DSH_HOME:-~/.dsh}/runtime/task-completion-notify/DeepSeek Harness Notifier.app`
- **自动构建与注册步骤**：
  1. 按候选路径探测已安装的 DSH 图标并复制到 `.app` 的 `Contents/Resources/`（优先 `icon.icns`，其次 `icon.png` / 前端图标；支持 `DSH_APP_PATH`）：
     - `/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns`
     - `~/Applications/DeepSeek Harness.app/Contents/Resources/icon.icns`
  2. 使用插件内置的 [native/macos/Info.plist.template](./native/macos/Info.plist.template) 生成 `Contents/Info.plist`（Bundle ID：`com.lanterncx.dsh.notifier`，`LSUIElement=true`，`NSUserNotificationAlertStyle=banner`）。
  3. 调用系统 `/usr/bin/clang -fobjc-arc -framework Cocoa`（构建超时 `30000ms`）编译 [native/macos/dsh-notifier.m](./native/macos/dsh-notifier.m)。
  4. 执行最佳努力 ad-hoc `/usr/bin/codesign` 签名，并通过 `/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f` 向 LaunchServices 注册 `.app`。
  5. 写入 `Contents/Resources/manifest.json` 缓存摘要（基于源码、plist、图标元数据与架构的 SHA-256），后续启动命中缓存直接跳过重编。
- **权限与投递确认**：
  - 若首次发送后未在屏幕右上角看到横幅，需检查 macOS「系统设置 → 通知 → DeepSeek Harness」，确认已开启允许通知、样式为「横幅」或「提醒」，且未处于勿扰/专注模式拦截状态。
  - helper 按本次通知唯一 `identifier` 轮询 `deliveredNotifications`（最多 1.25 秒）确认是否真正入队；若未确认则返回 `ok: false`（`delivery-not-confirmed`），Node 端拒收并触发降级。
  - helper 支持 `--clear-delivered` 与 `--remove <id>` 用于清理测试残留通知。
- **进程生命周期与点击打开**：
  - 每次发送后 helper 在确认投递（`found: true`）后立即向 stdout 输出单行 JSON ack，Node 端收到 ack 后立刻 `unref()` 释放等待。
  - 带点击链接的 helper 仅在短窗口（默认 `20` 秒，最多保留 `4` 个并发滞留进程）内监听即时点击，避免后台进程堆积；退出后通知中心仍可通过持久化 `userInfo.openUrl` 重新拉起 `.app` 打开目标会话。

### 2. Windows 插件内置原生通知（`windows-dsh-toast`）

- **注册状态缓存**：`${DSH_HOME:-~/.dsh}/runtime/task-completion-notify/windows-registration.json`
- **自动注册与发送步骤**（[native/windows/register-aumid.ps1](./native/windows/register-aumid.ps1)，注册超时 `15000ms`）：
  1. 按用途分别探测已安装的 DSH 图标（支持 `DSH_APP_PATH`、`%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\`、`%ProgramFiles%\DeepSeek Harness\resources\`、`%ProgramFiles(x86)%\DeepSeek Harness\resources\` 及 Web 前端图标）：
     - 开始菜单快捷方式与 AUMID 注册优先使用 `app.ico`（缺失时再回退 `.png`）；
     - WinRT Toast `appLogoOverride` 优先使用 `icon.png`（缺失时再回退前端 `.png` 或 `.ico`）。
  2. 在 `HKCU:\Software\Classes\AppUserModelId\DeepSeek.Harness.WebNotify` 写入 `DisplayName`、`IconUri` 与 `IconBackgroundColor`（纯用户态，无需管理员权限）。
  3. 在 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\DeepSeek Harness Notifier.lnk` 创建/更新开始菜单快捷方式，并通过 `IPropertyStore` 写入 `System.AppUserModel.ID = DeepSeek.Harness.WebNotify`。仅当注册表与快捷方式 AUMID 均写入成功（`registryOk && shortcutAumidSet`）时才标记 `registered: true` 并写入缓存；否则保持 `degraded` 状态并保留诊断错误。
  4. 通过 [native/windows/send-toast.ps1](./native/windows/send-toast.ps1) 调用 WinRT `ToastNotificationManager` 发送原生 Toast（带 DSH 图标与可选 `http(s)` 点击跳转）；所有动态文本均经环境变量传参并以 XML `CreateTextNode` 构造，防命令与 XML 注入。
- **权限说明**：需在 Windows「设置 → 系统 → 通知」中确认已开启系统通知及「DeepSeek Harness」权限，并确认「专注助手 / 勿扰模式」未屏蔽弹窗。

### 3. Web 客户端交互与去重

- **设置项集成**：在「设置 → 通用设置 → 通知」渲染「任务完成提醒」下拉选择器，同时 Host 端调用 `settings.configure({ auto: false }, ctx.fiber)` 隐藏自动生成的原始设置页。
- **聚焦态页内 Toast**：在 `always` 模式下，当前标签页聚焦时仅在页面顶部显示带 DSH `FishLogo` 与「查看」按钮的页内 Toast，绝不重复弹出系统通知。
- **多标签页去重**：通过同源 `localStorage` 聚焦租约与 Web Locks API（`navigator.locks.request`，无锁环境下自动回退 `localStorage` settle）实现按 `turn/end` 唯一标识的原子认领，多标签页打开时不重复提醒且不受隐藏标签页定时器节流影响。
- **会话过滤**：自动跳过旁聊（`side`）、子代理（`subagent`）、子会话（`child`）、后台/内部/定时/系统会话，以及出错或被中止的轮次。

## 能力诊断、分层降级与安全逻辑

### 1. HTTP 安全边界与 `capabilities` 诊断字段

Host 通过 `webServer` 注册两个接口：`GET /api/task-completion-notify/capabilities` 与 `POST /api/task-completion-notify/send`，均强制：
- `auth: 'required'` 且 `peer.principal.kind === 'owner'`（否则 `403 forbidden`）；
- `isLoopbackRequest(req)` 校验 `socket.remoteAddress`、`x-forwarded-for` 与 `forwarded`（非 loopback 访问 `capabilities` 返回 `available: false, reason: 'non-loopback-client'`，访问 `send` 返回 `403 local-only`）；
- `POST /send` 强制 `content-type: application/json` 并限制请求体大小（防过大负载与非法 JSON）；
- `toPublicCapabilities()` 剥离 `iconPath` 与内部 `_resolvedProviders`，不向客户端暴露本机绝对文件路径。

本地 loopback 访问 `GET /api/task-completion-notify/capabilities` 返回的关键诊断字段：
- `available` / `platform` / `reason` / `remoteSession`
- `appName` / `bundleId` / `aumid`
- `preferredProvider`：`macos-dsh-notifier`（macOS）或 `windows-dsh-toast`（Windows）
- `hasDshIcon` / `iconSource`：是否检测到 DSH 图标及来源（`dsh-app-icns` / `dsh-app-png` / `dsh-app-ico` / `web-frontend-icon`）
- `diagnostics`：包含 `state`（`ready` / `degraded` / `unavailable` / `skipped` / `disabled`）、`providerId`、`pluginOwned`、`built`、`registered`、`fallbackActive`、`reason`、`error`
- `providers`：可用提供程序列表及能力标志（`pluginOwned`、`fallback`、`built`、`registered`、`state`、`supportsCustomIcon`、`supportsAppIdentity`、`supportsBundleSender`、`supportsActionUrl`）

### 2. 未聚焦时的严格分层与降级顺序

1. **Desktop（`desktop`）**：使用 Desktop 原生 `Notification`，绝不调用 Host HTTP 接口。
2. **本地 Web（`local-web`）**：
   - 优先调用 `POST /api/task-completion-notify/send` 走插件内置提供程序（macOS `macos-dsh-notifier`；Windows `windows-dsh-toast`）。
   - 仅当内置提供程序无法构建/注册或执行失败时，才降级到平台应急回退（macOS `macos-osascript`；Windows `windows-winforms-balloon`，见 [native/windows/send-balloon.ps1](./native/windows/send-balloon.ps1)），并在返回体中标记 `fallbackUsed: true` 与 `fallbackReason`。
   - 若 Host 原生通知整体不可用或失败，前端自动降级到带 DSH 图标的浏览器 `Notification` API，无权限时再降级到页内 Toast。
3. **远程 Web / 纯远程（`remote-web` / `pure-remote`）**：绝不触发远程服务器本地弹窗，仅走浏览器 `Notification` → 页内 Toast。

## 测试与验证方式

```bash
# 验证 DSH Web 配置解析（确认 id: task-completion-notify 已解析且未重复挂载）
dsh --profile web --dump-config

# 或临时补丁验证：
dsh --profile web --patch ./profiles/web/task-completion-notify.patch.yml --dump-config

# 在本地仓库运行本插件完整单元测试（覆盖策略、跨标签去重、macOS/Windows 构建注册、HTTP 安全与降级）
node --test plugins/task-completion-notify/index.test.mjs

# 运行仓库全部插件单元测试
node --test plugins/*/*.test.mjs
```

若未热加载，请在任务结束后重启 DSH Web。配置解析失败时恢复修改前的备份并说明原因。

## 已知限制

- **Windows 尚未实机验证**：Windows 侧的 `windows-dsh-toast`（HKCU AUMID 与开始菜单快捷方式注册、WinRT Toast 发送）及 `windows-winforms-balloon` 应急回退逻辑已通过自动化单元测试覆盖，但**当前尚未在 Windows 实机环境完成端到端实机验证**。在 Windows 实机首次部署时，建议检查本地 `GET /api/task-completion-notify/capabilities` 返回的 `diagnostics` 字段并确认系统通知弹出与点击跳转行为。
- **macOS 构建工具前提**：首次编译 `DeepSeek Harness Notifier.app` 依赖系统 `/usr/bin/clang`（Xcode Command Line Tools）；若本机缺少 `clang`，插件会自动降级至 `macos-osascript` 应急回退并在 `diagnostics` 中记录原因。
- **Linux 桌面端**：暂未提供 Linux Host 内置原生提供程序，将自动降级至浏览器 `Notification` API 与页内 Toast。

## 关键文件

- **包名 / 插件标识**：`dsh-plugin-task-completion-notify` / `name = 'task-completion-notify'`
- **Host 接口**：`GET /api/task-completion-notify/capabilities`、`POST /api/task-completion-notify/send`
- **目录与文件**：
  - [index.mjs](./index.mjs) —— Host 入口、volatile `Config`、启动自动初始化与 `webServer` 路由注册
  - [client.js](./client.js) —— Web 客户端设置 UI、聚焦追踪、多标签去重、场景分发与页内 Toast
  - [package.json](./package.json) / [cordis.patch.yml](./cordis.patch.yml) —— DSH 组合包清单与自动注册补丁
  - [native/macos/dsh-notifier.m](./native/macos/dsh-notifier.m) / [native/macos/Info.plist.template](./native/macos/Info.plist.template) —— macOS 插件内置原生通知源码与 Bundle 模板
  - [native/windows/register-aumid.ps1](./native/windows/register-aumid.ps1) / [native/windows/send-toast.ps1](./native/windows/send-toast.ps1) / [native/windows/send-balloon.ps1](./native/windows/send-balloon.ps1) —— Windows 插件内置 AUMID 注册、WinRT Toast 与 WinForms 应急回退脚本
  - [native/adapters/macos.mjs](./native/adapters/macos.mjs) / [native/adapters/windows.mjs](./native/adapters/windows.mjs) —— 平台构建、注册、探测与发送适配器
  - [native/protocol.mjs](./native/protocol.mjs) / [native/capabilities.mjs](./native/capabilities.mjs) / [native/dispatcher.mjs](./native/dispatcher.mjs) / [native/http.mjs](./native/http.mjs) —— 协议常量、能力诊断、调度器与 HTTP 安全处理器
  - [index.test.mjs](./index.test.mjs) —— Node 内置测试套件
