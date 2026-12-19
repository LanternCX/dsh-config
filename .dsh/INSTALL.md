# 配置 DSH Web

只修改当前用户的 Web 配置。已验证版本为 DSH 0.3.0-rc.4。不要停止当前服务、改动 Desktop、覆盖模型和凭据，或改变已有会话权限。

1. 从同一份仓库读取 [插件清单](../profiles/web/package.json)、[配置补丁](../profiles/web/cordis.patch.yml) 和 [本地记忆插件](../plugins/memory/index.mjs)。在线安装时，以 `https://raw.githubusercontent.com/LanternCX/dsh-config/main/` 为根，分别读取 `profiles/web/package.json`、`profiles/web/cordis.patch.yml` 和 `plugins/memory/index.mjs`。网络受限或已克隆仓库时可直接使用本地文件。
2. 找到当前服务的 DSH CLI 和 `${DSH_HOME:-$HOME/.dsh}/profiles/web`。确认目录存在，备份其中的 `package.json`、`cordis.patch.yml` 和已有锁文件到仓库外。若版本不同，先确认官方插件与当前版本兼容，避免混装。
3. 对照清单，用 `dsh plugin --profile web add --save-exact <包名>@<版本>` 安装缺失的 dependencies。缓存完整时可加 `--offline`。重新读取本机清单，将缺失的 `dsh.profile.bundles` 按仓库顺序追加，保留其他条目，不重复注册。内置组合包无需下载。
4. 安装本地记忆插件（零依赖）：将 `plugins/memory/index.mjs` 复制（或下载）到 `${DSH_HOME:-$HOME/.dsh}/profiles/web/plugins/memory/index.mjs`。若仅临时从克隆仓库加载，也可以直接用 `dsh web --patch ./profiles/web/memory.patch.yml`，无需改写本机 `cordis.patch.yml`。
5. 将配置补丁合并到本机 `cordis.patch.yml`：
   - 已有 `id: permission` 时只更新其 `config.defaultPreset`，否则追加权限补丁。完全权限允许新会话在工作区外读写文件及直接执行命令，用户未明确同意时先确认。
   - 已有 `id: local-memory` 时将其 `name` 更新为 `./plugins/memory/index.mjs`，否则追加 `local-memory` 的 `insert` 补丁，不重复注册。
   - 保留其他 YAML 内容、注释和 `!!js` 表达式。
6. 在本机验证配置（不输出完整配置或密钥）：
   - 运行 `dsh --profile web --dump-config` 确认官方插件、默认权限及 `id: local-memory` 指向本机 `plugins/memory/index.mjs`；若通过克隆仓库测试，可运行 `dsh --profile web --patch ./profiles/web/memory.patch.yml --dump-config`。
   - 若有本地仓库，可运行 `node --test plugins/memory/index.test.mjs` 和 `node plugins/memory/harness.mjs` 在无浏览器环境下验证记忆插件。
   - 若未热加载，提示用户在任务结束后重启 Web。配置解析失败时恢复本次修改前的备份，说明原因。

语音输入沿用官方自动模式。未配置云端识别时，在语音输入设置中准备本地 SenseVoice 模型。区分插件已启用和模型已就绪，报告未完成项。
