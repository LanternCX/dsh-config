# 配置 DSH Web / Desktop

只修改用户明确指定的目标配置（`web` 或 `desktop`）。本仓库按上游 DSH 版本使用**不可变 Git Tag** 管理发布（`dsh-<version>`），**不维护跨版本兼容矩阵**：安装时必须先按本机 `dsh --version` 找到对应的 `dsh-<version>` tag，再从该 tag 读取安装文档、配置和插件；无匹配 tag 或版本不一致时直接拒绝安装。不要停止正在运行的 Web 服务、改动未请求的另一端 profile、覆盖模型和凭据，或改变已有会话权限。项目概览见 [README.md](../README.md)。

## 版本与 Git Tag 对应关系

| 上游 DSH 版本 | 不可变 Git Tag | 状态 |
| --- | --- | --- |
| `0.3.0-rc.4` | `dsh-0.3.0-rc.4` | 已发布（指向支持 `rc.4` 的 `main` 提交） |
| `0.3.0-rc.5` | `dsh-0.3.0-rc.5` | 已发布（指向支持 `rc.5` 的 `main` 提交） |
| `0.4.0-rc.1` | `dsh-0.4.0-rc.1` | 已发布（指向支持 `0.4.0-rc.1` 的 `main` 提交） |
| `0.4.0-rc.2` | `dsh-0.4.0-rc.2` | 待本迁移 PR 合并到 `main` 后，在 `main` 上打 tag 发布 |

- 每个 tag 内的 `.dsh/compat.json` 与 `.dsh/preflight.mjs` **只允许精确对应的上游版本**，禁止混装或回退兼容。
- **发布约定**：每轮上游版本迁移 PR 合并到 `main` 后，在 `main` 对应提交上创建不可变 annotated tag（例如 `git tag -a dsh-0.4.0-rc.2 <main-commit> -m "Release configuration for DeepSeek Harness 0.4.0-rc.2" && git push origin refs/tags/dsh-0.4.0-rc.2`），不在 feature 分支上提前打正式 tag，不移动已发布 tag。

## 包含的本地插件

本仓库包含八个本地插件组合包，详细配置项、运行机制、降级逻辑与单插件排障见各自安装文档：

- **跨会话记忆**（`dsh-plugin-local-memory`）：[plugins/memory/INSTALL.md](../plugins/memory/INSTALL.md)
- **消息编辑与回退**（`dsh-plugin-message-edit-rewind`）：[plugins/message-edit-rewind/INSTALL.md](../plugins/message-edit-rewind/INSTALL.md)
- **任务完成提醒**（`dsh-plugin-task-completion-notify`）：[plugins/task-completion-notify/INSTALL.md](../plugins/task-completion-notify/INSTALL.md)
- **强制打断对话**（`dsh-plugin-force-interrupt`）：[plugins/force-interrupt/INSTALL.md](../plugins/force-interrupt/INSTALL.md)
- **快捷命令面板**（`dsh-plugin-command-palette`）：[plugins/command-palette/INSTALL.md](../plugins/command-palette/INSTALL.md)
- **快捷键方案**（`dsh-plugin-keymap-presets`）：[plugins/keymap-presets/INSTALL.md](../plugins/keymap-presets/INSTALL.md)
- **工作树工作流**（`dsh-plugin-worktree-flow`）：[plugins/worktree-flow/INSTALL.md](../plugins/worktree-flow/INSTALL.md)
- **进度更新**（`dsh-plugin-codex-progress-updates`）：[plugins/codex-progress-updates/INSTALL.md](../plugins/codex-progress-updates/INSTALL.md)

## 安装步骤（Web / Desktop 通用流程）

设目标 profile 为 `<profile>`（`web` 或 `desktop`）：

1. **按本机 DSH 版本定位不可变 Git Tag（主分支入口强制步骤）**：
   - 在执行任何 `dsh plugin add` 或修改 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 之前，先只读检测本机真实 DSH 版本并定位对应的 `dsh-<version>` tag（如 `0.3.0-rc.4` → `dsh-0.3.0-rc.4`，`0.3.0-rc.5` → `dsh-0.3.0-rc.5`，`0.4.0-rc.1` → `dsh-0.4.0-rc.1`，`0.4.0-rc.2` → `dsh-0.4.0-rc.2`）：
     - 已克隆仓库时：
       ```bash
       node .dsh/preflight.mjs --resolve-tag
       ```
     - 在线安装（无本地仓库）时，先从 `https://raw.githubusercontent.com/LanternCX/dsh-config/main/` 下载 `.dsh/compat.json` 和 `.dsh/preflight.mjs` 到临时目录（不要写入真实 `~/.dsh/profiles/<profile>`），再执行：
       ```bash
       node preflight.mjs --resolve-tag --compat compat.json
       ```
     - 若 `dsh` 不在默认 `PATH` 中，脚本在 macOS 上会自动探测 `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`，也可通过 `--dsh-bin <路径>` 或 `DSH_BIN` 指定。
   - **没有匹配 tag（退出码非 `0`）时立即拒绝安装**：禁止混装、禁止使用 `main` 最新代码回退兼容、禁止修改任何 profile 或锁文件。
   - **找到对应 tag `<tag>` 后，后续所有文件都必须从 `<tag>` 读取（而不是 `main`）**：
     - 在线安装：改用 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/` 作为根目录，重新拉取该 tag 下的 `.dsh/INSTALL.md`、`.dsh/compat.json`、`.dsh/preflight.mjs`、`profiles/` 与 `plugins/`。
     - 本地克隆：执行 `git checkout <tag>` 后再继续。
2. **在目标 Tag 内执行精确版本预检（强制）**：
   - 切到目标 `<tag>` 后，运行该 tag 内的预检脚本校验本机 DSH 版本与 tag 内官方包/插件声明精确一致：
     - 本地仓库（已在 `<tag>`）：
       ```bash
       node .dsh/preflight.mjs --profile <profile>
       ```
     - 在线安装（已从 `<tag>` 下载到临时目录）：
       ```bash
       node preflight.mjs --profile <profile> --compat compat.json
       ```
   - **退出码非 `0` 时一律立即中止安装**：包括版本不匹配、无法识别版本号、找不到 DSH CLI 或包版本不一致。此时**禁止**执行任何 `dsh plugin add`，**禁止**修改任何 profile 与锁文件。
3. 预检通过后，从同一 `<tag>` 读取目标 profile 的插件清单与配置补丁（Web：[profiles/web/package.json](../profiles/web/package.json)、[profiles/web/cordis.patch.yml](../profiles/web/cordis.patch.yml)；Desktop：[profiles/desktop/package.json](../profiles/desktop/package.json)、[profiles/desktop/cordis.patch.yml](../profiles/desktop/cordis.patch.yml)），以及八个本地插件 bundle 目录。在线安装时，以 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/` 为根，分别读取：
   - `.dsh/{compat.json,preflight.mjs}`
   - `profiles/<profile>/package.json`
   - `profiles/<profile>/cordis.patch.yml`
   - `plugins/memory/{package.json,index.mjs,client.js,cordis.patch.yml}`
   - `plugins/message-edit-rewind/{package.json,index.mjs,client.js,cordis.patch.yml}`
   - `plugins/task-completion-notify/{package.json,index.mjs,client.js,cordis.patch.yml}` 以及其 `native/` 目录下的运行文件：
     - `native/{macos.mjs,windows.mjs}`
     - `native/macos/{dsh-notifier.m,Info.plist.template}`
     - `native/windows/{register-aumid.ps1,send-toast.ps1}`
   - `plugins/force-interrupt/{package.json,index.mjs,cordis.patch.yml}`
   - `plugins/command-palette/{package.json,index.mjs,client.js,cordis.patch.yml}`
   - `plugins/keymap-presets/{package.json,index.mjs,client.js,cordis.patch.yml}`
   - `plugins/worktree-flow/{package.json,index.mjs,client.js,cordis.patch.yml}`
   - `plugins/codex-progress-updates/{package.json,index.mjs,cordis.patch.yml}`
   网络受限或已克隆仓库时可直接使用本地文件。
4. 确认 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 目录存在，先将 `package.json`、`cordis.patch.yml`、`cordis.yml` 和已有锁文件备份到仓库外目录（如 `~/.dsh/backups/`）。
5. 安装官方插件并同步 `dsh.profile.bundles`：
   - 对照 `profiles/<profile>/package.json`（与 `.dsh/compat.json` 一致），用 `dsh plugin --profile <profile> add --save-exact <包名>@<版本>` 安装缺失的官方 npm 依赖（如 `@deepseek-ai/dsh-client-ui-sidechat@0.4.0-rc.2`）。缓存完整时可加 `--offline`。
   - 重新读取本机 `package.json`，将缺失的官方 `dsh.profile.bundles` 按仓库顺序追加，保留其他条目（Desktop 必须保留 `@deepseek-ai/dsh-desktop-host` 及本机已有桌面扩展），不重复注册。内置组合包无需下载。
6. 安装本地自定义插件组合包（具体细节见各自 `INSTALL.md`）：
   - **跨会话记忆**（[plugins/memory/INSTALL.md](../plugins/memory/INSTALL.md)）：在线安装时将 `plugins/memory/` 的 4 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/memory/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile <profile> add <本地 plugins/memory 目录路径>` 安装 `dsh-plugin-local-memory`。
   - **消息编辑与回退**（[plugins/message-edit-rewind/INSTALL.md](../plugins/message-edit-rewind/INSTALL.md)）：在线安装时将 `plugins/message-edit-rewind/` 的 4 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/message-edit-rewind/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile <profile> add <本地 plugins/message-edit-rewind 目录路径>` 安装 `dsh-plugin-message-edit-rewind`。
   - **任务完成提醒**（[plugins/task-completion-notify/INSTALL.md](../plugins/task-completion-notify/INSTALL.md)）：在线安装时按原有目录结构将 `plugins/task-completion-notify/` 的全部运行文件（含 `native/`）保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/task-completion-notify/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile <profile> add <本地 plugins/task-completion-notify 目录路径>` 安装 `dsh-plugin-task-completion-notify`。
   - **强制打断对话**（[plugins/force-interrupt/INSTALL.md](../plugins/force-interrupt/INSTALL.md)）：在线安装时将 `plugins/force-interrupt/` 的 3 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/force-interrupt/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile <profile> add <本地 plugins/force-interrupt 目录路径>` 安装 `dsh-plugin-force-interrupt`（Host-only 组合包，复用现有「插话」模式）。
   - **快捷命令面板**（[plugins/command-palette/INSTALL.md](../plugins/command-palette/INSTALL.md)）：在线安装时将 `plugins/command-palette/` 的 4 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/command-palette/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile <profile> add <本地 plugins/command-palette 目录路径>` 安装 `dsh-plugin-command-palette`。
   - **快捷键方案**（[plugins/keymap-presets/INSTALL.md](../plugins/keymap-presets/INSTALL.md)）：在线安装时将 `plugins/keymap-presets/` 的 4 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/keymap-presets/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile <profile> add <本地 plugins/keymap-presets 目录路径>` 安装 `dsh-plugin-keymap-presets`。
   - **工作树工作流**（[plugins/worktree-flow/INSTALL.md](../plugins/worktree-flow/INSTALL.md)）：在线安装时将 `plugins/worktree-flow/` 的 4 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/worktree-flow/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile <profile> add <本地 plugins/worktree-flow 目录路径>` 安装 `dsh-plugin-worktree-flow`（依赖官方 `@deepseek-ai/dsh-experimental-forge-bundle`）。
   - **进度更新**（[plugins/codex-progress-updates/INSTALL.md](../plugins/codex-progress-updates/INSTALL.md)）：在线安装时将 `plugins/codex-progress-updates/` 的 3 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/codex-progress-updates/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile <profile> add <本地 plugins/codex-progress-updates 目录路径>` 安装 `dsh-plugin-codex-progress-updates`（Host-only 组合包，3 个文件）。
   - 八个组合包均声明了 `dsh.bundle.patch: "./cordis.patch.yml"`（除 `force-interrupt` 与 `codex-progress-updates` 为 Host-only 外均声明了 `dsh.client`），`dsh plugin add` 会自动写入依赖、加入 `dsh.profile.bundles`，并在加载时同时挂载各自的 Host 插件与前端界面。
   - 若仅在 Web 版从克隆仓库临时测试 Host 插件（不改写本机 profile、不含前端界面），可使用 `dsh web --patch ./profiles/web/<plugin>.patch.yml`；Desktop 版由 Electron 直接拉起，不支持 CLI `--patch` 方式启动。
7. 将 `profiles/<profile>/cordis.patch.yml` 合并到本机 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>/cordis.patch.yml`：
   - 已有 `id: permission` 时只更新其 `config.defaultPreset`，否则追加权限补丁。完全权限允许新会话在工作区外读写文件及直接执行命令，用户未明确同意时先确认。
   - 合并 `id: ui-chat`（`foldedReplies: final`），使阶段进度更新随工作过程折叠、仅保留最终回答以对齐 Codex。
   - Desktop 版如需默认以「插话」模式配合强制打断对话，可合并 `id: ui-conversation`（`busyEnter: steer`）。
   - 不要在本机 `cordis.patch.yml` 中手动 `insert` `id: local-memory`、`id: message-edit-rewind`、`id: task-completion-notify`、`id: force-interrupt`、`id: command-palette`、`id: keymap-presets`、`id: worktree-flow` 或 `id: codex-progress-updates`（避免与组合包自带的 `cordis.patch.yml` 重复挂载）；若此前有旧的手动条目，先移除。
   - 保留其他 YAML 内容、模型/凭据配置、桌面账户配置、注释和 `!!js` 表达式。
8. 在本机验证配置（不输出完整配置或密钥）：
   - **Web 版**：运行 `dsh --profile web --dump-config` 确认官方插件、默认权限及 8 个自定义插件均已解析且未重复挂载。
   - **Desktop 版**：`dsh --profile desktop` 由 Electron 独占管理，CLI 直接执行 `dsh --profile desktop --dump-config` 会提示受 Electron 管理；可使用 Desktop 自带的 `dsh plugin --profile desktop` 管理依赖，并通过 `@deepseek-ai/dsh` 的 `runDumpConfig("desktop", false, [])`（或直接启动 DeepSeek Harness Desktop 客户端）验证配置解析且无重复挂载。
   - 若有本地仓库，可运行全量无浏览器测试验证插件契约与版本门禁：
     ```bash
     node --test .dsh/preflight.test.mjs plugins/*/*.test.mjs
     node plugins/memory/harness.mjs
     ```
   - 若未热加载，Web 版在任务结束后重启 Web 并刷新浏览器页面；Desktop 版退出并重新打开 **DeepSeek Harness** 桌面应用即可生效。配置解析失败时恢复本次修改前的备份，说明原因。
   - 安装任务完成提醒后：Web 版在 macOS 首次触发会请求系统通知授权，需点击「允许」并在「系统设置 → 通知 → DeepSeek Harness」开启横幅或提醒；Desktop 版自动跳过 Web 本机 `dsh-notifier` 辅助进程，走 Electron/浏览器原生通知与页内 Toast。
   - Desktop 版中，快捷命令面板与快捷键方案会自动启用桌面端键位映射（如命令面板默认 `Cmd/Ctrl + Shift + P`）。

语音输入沿用官方自动模式。未配置云端识别时，在语音输入设置中准备本地 SenseVoice 模型。区分插件已启用和模型已就绪，报告未完成项。
