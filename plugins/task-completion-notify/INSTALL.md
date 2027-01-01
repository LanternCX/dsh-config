# task-completion-notify 安装与技术文档

面向 DSH Web 普通主会话的任务完成提醒组合包（`dsh-plugin-task-completion-notify`）。在「设置 → 通用设置 → 通知」提供单一「任务完成提醒」选择器，内置 macOS 与 Windows 原生通知适配（零第三方通知工具依赖），原生通道失败时由前端直接降级至浏览器 `Notification` 或页内 Toast，并支持多标签页去重。

功能概览与界面预览见 [README.md](./README.md)。

## 安装与启用方式

> 版本门禁：精确支持的上游 DSH 版本与适用 profile 以 [`.dsh/compat.json`](../../.dsh/compat.json) 和本插件 [`package.json`](./package.json) 的 `dshCompat` 为准（完整 tag 定位与跨端安装流程见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)）。安装前必须先执行 `node .dsh/preflight.mjs --profile <profile>`（`<profile>` 为 `web` 或 `desktop`），版本不匹配或无法识别时立即中止，禁止执行 `dsh plugin add` 或修改目标 profile。通过后确认 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 存在并备份 `package.json`、`cordis.patch.yml` 及锁文件；不要停止当前 DSH 服务、改动未请求的另一端 profile、覆盖模型凭据或改变已有会话权限。

### 方式一：作为 DSH 组合包安装（推荐，含 Host 接口与 Web 客户端）

**在线安装（无本地仓库时）**：

1. 先按 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md) 定位并切换到匹配本机 DSH 版本的不可变 tag `<tag>`，再以 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/plugins/task-completion-notify/` 为根，按原有目录结构下载以下文件并保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/task-completion-notify/`）：
   - `package.json`
   - `index.mjs`
   - `client.js`
   - `cordis.patch.yml`
   - `native/macos.mjs`
   - `native/windows.mjs`
   - `native/macos/dsh-notifier.m`
   - `native/macos/Info.plist.template`
   - `native/windows/register-aumid.ps1`
   - `native/windows/send-toast.ps1`
2. 执行安装命令：

```bash
dsh plugin --profile web add "${DSH_HOME:-$HOME/.dsh}/plugins/task-completion-notify"
```

**从已克隆仓库安装**：

```bash
dsh plugin --profile web add ./plugins/task-completion-notify
```

安装后，`plugins/task-completion-notify/package.json` 通过 `dsh.bundle.patch`（`./cordis.patch.yml`）与 `dsh.client` 自动写入依赖、加入 `dsh.profile.bundles`，并在加载时同时挂载 Host 插件（`id: task-completion-notify`）与 Web 客户端（`client.js`）。

> 注意：不要再在本机 `${DSH_HOME:-$HOME/.dsh}/profiles/web/cordis.patch.yml` 中手动 `insert` `id: task-completion-notify`，否则会与组合包自带的 `cordis.patch.yml` 重复挂载；若此前存在旧的手动条目，请先移除。对应 Profile 清单参考 [profiles/web/package.json](../../profiles/web/package.json)。

### 方式二：仅临时挂载 Host 插件（不修改本机 Profile，不含 Web 界面）

```bash
dsh web --patch ./profiles/web/task-completion-notify.patch.yml
```

## 配置项与环境变量

插件通过 `@deepseek-ai/schemastery`（不可用时回退内置零依赖 schema）导出 `Config`：

| 配置项 | 类型 | 默认值 | 动态生效 | 说明 |
|---|---|---|---|---|
| `policy` | `'always' \| 'unfocused' \| 'never'` | `'unfocused'` | 是（volatile） | `always`：聚焦时显示页内 Toast，未聚焦时发送系统通知；`unfocused`：仅未聚焦时发送系统通知；`never`：完全关闭提醒 |

Host 端可选环境变量：

| 环境变量 | 说明 |
|---|---|
| `DSH_APP_PATH` | 自定义已安装 DSH 应用目录，用于查找原生通知图标 |
| `DSH_HOME` | DSH 运行时根目录（默认 `$HOME/.dsh`），macOS `.app` 产物写入其下的 `runtime/task-completion-notify/` |
| `DSH_REMOTE_HOST` | 设为非空且非 `0`/`false` 时标记为远程 Host，拒绝触发本机弹窗 |
| `SSH_CONNECTION` / `SSH_CLIENT` / `SSH_TTY` | 任意存在时自动识别为远程 SSH 会话，拒绝触发本机弹窗 |

## 架构与运行行为

### 1. Host 接口与安全边界

Host（[index.mjs](./index.mjs)）调用 `settings.configure({ auto: false }, ctx.fiber)` 隐藏自动生成的原始设置页，并在 `webServer` 注册单一接口 `POST /api/task-completion-notify/send`：
- 强制 `auth: 'required'` 且 `peer.principal.kind === 'owner'`（否则返回 `403`）；
- 校验本机 loopback（拒绝非本机来源及携带 `x-forwarded-for` / `forwarded` 的代理请求）；
- 检测到远程/SSH 环境变量时直接拒绝；
- 强制 `application/json` 且限制请求体大小（16 KB）。

### 2. macOS 原生通知（[native/macos.mjs](./native/macos.mjs)）

- **产物目录**：`${DSH_HOME:-~/.dsh}/runtime/task-completion-notify/DeepSeek Harness Notifier.app`
- 当 helper 可执行文件缺失、Bundle ID 变更或源码/模板更新（基于文件 `mtime` 判断）时，自动复制已安装 DSH 的 `icon.icns`、生成 `Contents/Info.plist`（Bundle ID：`com.lanterncx.dsh.notify`）、调用 `/usr/bin/clang -fobjc-arc -framework Cocoa -framework UserNotifications` 编译 [native/macos/dsh-notifier.m](./native/macos/dsh-notifier.m)、执行 best-effort ad-hoc `codesign` 并调用 `lsregister -f` 注册。
- 使用 `UNUserNotificationCenter` 投递可见原生通知：首次发送时自动拉起 macOS 系统授权弹窗（「DeepSeek Harness 想要发送通知」），helper 最长保持等待 10 分钟以便用户点击「允许」（Node 端等待 5 秒超时后释放而不强杀 helper，前端先自动回退浏览器 `Notification` 或页内 Toast）。仅在系统确认 `authorized && alertEnabled` 时才返回 `{"ok":true}`，未授权或横幅被关闭时诚实返回失败并由前端降级。
- 带 `openUrl` 的通知在收到 ack 后由 Node 立即释放等待，helper 短暂驻留监听即时点击，退出后通知中心也可重新拉起 `.app` 通过 `didReceiveNotificationResponse` 打开目标会话。
- 若未见横幅，请检查 macOS「系统设置 → 通知 → DeepSeek Harness」确认已允许通知且样式为「横幅」或「提醒」，并确认未开启勿扰/专注模式。

### 3. Windows 原生通知（[native/windows.mjs](./native/windows.mjs)）

- 首次发送或开始菜单快捷方式缺失时，调用 [native/windows/register-aumid.ps1](./native/windows/register-aumid.ps1) 在 `HKCU:\Software\Classes\AppUserModelId\DeepSeek.Harness.WebNotify` 注册纯用户态 AUMID，并在 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\DeepSeek Harness Notifier.lnk` 创建带 `System.AppUserModel.ID` 与 DSH 图标的快捷方式。
- 通过 [native/windows/send-toast.ps1](./native/windows/send-toast.ps1) 调用 WinRT `ToastNotificationManager` 发送带 DSH 图标和点击跳转 URL 的原生 Toast；所有动态文本均经环境变量传参并以 `CreateTextNode` 构造 XML。
- 需在 Windows「设置 → 系统 → 通知」中确认开启系统通知及「DeepSeek Harness」权限。

### 4. Web 客户端分发、降级与过滤（[client.js](./client.js)）

- **设置项**：在「设置 → 通用设置 → 通知」渲染单一原生 `Menu` 选择器（中英文 i18n）及浏览器通知权限操作。
- **聚焦态**：`always` 仅显示带 DSH `FishLogo` 与「查看」按钮的页内 Toast，不弹系统通知；`unfocused` 与 `never` 静默。
- **未聚焦态**：
  - 本地 Web（loopback 地址且客户端为 macOS/Windows，非 Desktop）：先请求 `POST /api/task-completion-notify/send`；失败时直接回退浏览器 `Notification`（带 DSH 图标及点击打开会话），仍不可用则回退页内 Toast。
  - Desktop 或远程 Web：绝不调用 Host 接口，直接使用浏览器 `Notification` → 页内 Toast。
- **多标签去重与会话过滤**：结合同源 `localStorage` 聚焦租约与 Web Locks API（无锁时回退 `localStorage` settle）实现按 `turn/end` 唯一标识的原子认领；只提醒普通根会话（含 fork/rewind）正常完成的轮次，跳过旁聊、子代理、子会话、空白、后台/内部/定时/系统会话及失败/中止/重放事件。

## 测试与验证方式

```bash
# 验证 DSH Web 配置解析（确认 id: task-completion-notify 已解析且未重复挂载）
dsh --profile web --dump-config

# 或临时补丁验证：
dsh --profile web --patch ./profiles/web/task-completion-notify.patch.yml --dump-config

# 运行本插件测试（在 macOS 上包含真实 helper 构建与通知投递验证）
node --test plugins/task-completion-notify/index.test.mjs

# 运行真实浏览器（Chrome CDP）端到端测试（焦点/多标签/策略/真实 POST 与原生 helper）
node plugins/task-completion-notify/e2e.mjs

# 运行仓库全部插件测试
node --test plugins/*/*.test.mjs
```

若未热加载，请在任务结束后重启 DSH Web 并提示用户刷新浏览器页面。配置解析失败时恢复修改前的备份并说明原因。

### 安装后必须向用户确认的首次授权

- **不要只回复“插件已安装”**：在 macOS 上完成安装或首次验证后，必须明确提醒用户完成系统通知首次授权——系统右上角会弹出「DeepSeek Harness 想要发送通知」，请点击 **「允许」**；若错过或关闭弹窗，请引导用户打开「系统设置 → 通知 → DeepSeek Harness」开启通知并选择横幅/提醒，再确认已生效。
- 在 Windows 上提醒用户确认「设置 → 系统 → 通知」中已开启系统通知及「DeepSeek Harness」权限，且专注助手/勿扰模式未拦截弹窗。

## 已知限制

- **Windows 尚未实机验证**：Windows 侧 HKCU AUMID/快捷方式注册与 WinRT Toast 调用参数已通过单元测试覆盖，但**尚未在真实 Windows 桌面环境完成实机验收**。
- **macOS 构建工具前提**：首次编译内置 `.app` 依赖系统 `/usr/bin/clang`（Xcode Command Line Tools）；缺少时原生发送失败，客户端自动回退至浏览器通知或页内 Toast。
- **Linux 桌面端**：不提供 Linux Host 原生通知，客户端直接使用浏览器 `Notification` 或页内 Toast。

## 关键文件

- [index.mjs](./index.mjs) —— Host 入口、volatile `Config` 与 owner+loopback `POST /api/task-completion-notify/send`
- [client.js](./client.js) —— Web 设置行、焦点/多标签去重、会话过滤、路由降级与页内 Toast
- [native/macos.mjs](./native/macos.mjs) / [native/macos/dsh-notifier.m](./native/macos/dsh-notifier.m) / [native/macos/Info.plist.template](./native/macos/Info.plist.template) —— macOS 原生通知构建与发送
- [native/windows.mjs](./native/windows.mjs) / [native/windows/register-aumid.ps1](./native/windows/register-aumid.ps1) / [native/windows/send-toast.ps1](./native/windows/send-toast.ps1) —— Windows AUMID 注册与 WinRT Toast
- [package.json](./package.json) / [cordis.patch.yml](./cordis.patch.yml) —— DSH 组合包清单与自动注册补丁
- [index.test.mjs](./index.test.mjs) —— Node 内置行为测试套件
