# 配置 DSH Web

只修改当前用户的 Web 配置。已验证版本为 DSH 0.3.0-rc.4。不要停止当前服务、改动 Desktop、覆盖模型和凭据，或改变已有会话权限。

1. 从同一份仓库读取 [插件清单](../profiles/web/package.json) 和 [权限补丁](../profiles/web/cordis.patch.yml)。在线安装时，以 `https://raw.githubusercontent.com/LanternCX/dsh-config/main/` 为根，分别读取 `profiles/web/package.json` 和 `profiles/web/cordis.patch.yml`。网络受限时可直接使用本地仓库。
2. 找到当前服务的 DSH CLI 和 `${DSH_HOME:-$HOME/.dsh}/profiles/web`。确认目录存在，备份其中的 `package.json`、`cordis.patch.yml` 和已有锁文件到仓库外。若版本不同，先确认官方插件与当前版本兼容，避免混装。
3. 对照清单，用 `dsh plugin --profile web add --save-exact <包名>@<版本>` 安装缺失的 dependencies。缓存完整时可加 `--offline`。重新读取本机清单，将缺失的 `dsh.profile.bundles` 按仓库顺序追加，保留其他条目，不重复注册。内置组合包无需下载。
4. 将权限补丁合并到本机 `cordis.patch.yml`。已有 `id: permission` 时只更新其 `config.defaultPreset`，否则追加补丁。保留其他 YAML 内容、注释和 `!!js` 表达式。完全权限允许新会话在工作区外读写文件及直接执行命令，用户未明确同意时先确认。
5. 用 `dsh --profile web --dump-config` 在本机验证四个插件及默认权限，不输出完整配置或密钥。确认 Web 插件开关和新会话默认权限。若未热加载，提示用户在任务结束后重启 Web。配置解析失败时恢复本次修改前的备份，说明原因。

语音输入沿用官方自动模式。未配置云端识别时，在语音输入设置中准备本地 SenseVoice 模型。区分插件已启用和模型已就绪，报告未完成项。
