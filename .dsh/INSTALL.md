# 配置 DSH Web（总安装手册）

> **Agent 文档，普通用户无需阅读**：本手册供 DSH Agent 在为用户配置 DSH Web 时执行。普通用户请直接阅读根目录 [README.md](../README.md)。

只修改当前用户的 Web 配置。已验证版本为 DSH 0.3.0-rc.4。不要停止当前服务、改动 Desktop、覆盖模型和凭据，或改变已有会话权限。

## 包含的自定义插件手册

本仓库当前在 `main` 中包含两个可组合安装的本地插件，详细配置项、运行机制、降级逻辑与单插件排障请分别参阅其独立 Agent 文档：

- **跨会话记忆**（`dsh-plugin-local-memory`）：[plugins/memory/INSTALL.md](../plugins/memory/INSTALL.md)
- **消息编辑与回退**（`dsh-plugin-message-edit-rewind`）：[plugins/message-edit-rewind/INSTALL.md](../plugins/message-edit-rewind/INSTALL.md)

## 安装步骤

1. 从同一份仓库读取 [插件清单](../profiles/web/package.json)、[配置补丁](../profiles/web/cordis.patch.yml)，以及两个本地插件 bundle 目录（各包含 `package.json`、`index.mjs`、`client.js`、`cordis.patch.yml`）。在线安装时，以 `https://raw.githubusercontent.com/LanternCX/dsh-config/main/` 为根，分别读取：
   - `profiles/web/package.json`
   - `profiles/web/cordis.patch.yml`
   - `plugins/memory/{package.json,index.mjs,client.js,cordis.patch.yml}`
   - `plugins/message-edit-rewind/{package.json,index.mjs,client.js,cordis.patch.yml}`
   网络受限或已克隆仓库时可直接使用本地文件。
2. 找到当前服务的 DSH CLI 和 `${DSH_HOME:-$HOME/.dsh}/profiles/web`。确认目录存在，备份其中的 `package.json`、`cordis.patch.yml` 和已有锁文件到仓库外。若版本不同，先确认官方插件与当前版本兼容，避免混装。
3. 安装官方插件并同步 `dsh.profile.bundles`：
   - 对照 `profiles/web/package.json`，用 `dsh plugin --profile web add --save-exact <包名>@<版本>` 安装缺失的官方 npm 依赖（如 `@deepseek-ai/dsh-client-ui-sidechat@0.3.0-rc.4`）。缓存完整时可加 `--offline`。
   - 重新读取本机 `package.json`，将缺失的官方 `dsh.profile.bundles` 按仓库顺序追加，保留其他条目，不重复注册。内置组合包无需下载。
4. 安装本地自定义插件组合包（具体细节见各自 `INSTALL.md`）：
   - **跨会话记忆**（[plugins/memory/INSTALL.md](../plugins/memory/INSTALL.md)）：在线安装时将 `plugins/memory/` 的 4 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/memory/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile web add <本地 plugins/memory 目录路径>` 安装 `dsh-plugin-local-memory`。
   - **消息编辑与回退**（[plugins/message-edit-rewind/INSTALL.md](../plugins/message-edit-rewind/INSTALL.md)）：在线安装时将 `plugins/message-edit-rewind/` 的 4 个文件保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/message-edit-rewind/`），已克隆仓库时可直接使用本地绝对路径；执行 `dsh plugin --profile web add <本地 plugins/message-edit-rewind 目录路径>` 安装 `dsh-plugin-message-edit-rewind`。
   - 两个组合包均声明了 `dsh.bundle.patch: "./cordis.patch.yml"` 与 `dsh.client`，`dsh plugin add` 会自动写入依赖、加入 `dsh.profile.bundles`，并在加载时同时挂载各自的 Host 插件与 Web 客户端界面。
   - 若仅从克隆仓库临时测试 Host 插件（不改写本机 profile、不含 Web 界面），可分别使用 `dsh web --patch ./profiles/web/memory.patch.yml` 或 `dsh web --patch ./profiles/web/message-edit-rewind.patch.yml`。
5. 将 [profiles/web/cordis.patch.yml](../profiles/web/cordis.patch.yml) 合并到本机 `${DSH_HOME:-$HOME/.dsh}/profiles/web/cordis.patch.yml`：
   - 已有 `id: permission` 时只更新其 `config.defaultPreset`，否则追加权限补丁。完全权限允许新会话在工作区外读写文件及直接执行命令，用户未明确同意时先确认。
   - 不要在本机 `cordis.patch.yml` 中手动 `insert` `id: local-memory` 或 `id: message-edit-rewind`（避免与组合包自带的 `cordis.patch.yml` 重复挂载）；若此前有旧的手动条目，先移除。
   - 保留其他 YAML 内容、注释和 `!!js` 表达式。
6. 在本机验证配置（不输出完整配置或密钥）：
   - 运行 `dsh --profile web --dump-config` 确认官方插件、默认权限以及 `id: local-memory`（`name: dsh-plugin-local-memory`）、`id: message-edit-rewind`（`name: dsh-plugin-message-edit-rewind`）均已解析且未重复挂载。
   - 若有本地仓库，可运行以下无浏览器测试验证两套插件契约：
     ```bash
     node --test plugins/memory/index.test.mjs
     node plugins/memory/harness.mjs
     node --test plugins/message-edit-rewind/index.test.mjs
     ```
   - 若未热加载，提示用户在任务结束后重启 Web。配置解析失败时恢复本次修改前的备份，说明原因。

语音输入沿用官方自动模式。未配置云端识别时，在语音输入设置中准备本地 SenseVoice 模型。区分插件已启用和模型已就绪，报告未完成项。
