# dsh-config

我的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 版自用配置与插件集合。

## 插件与独立功能总览

点击下方文档链接查看每个插件的详细说明、配置项、安装方式、降级逻辑与测试方法：

| 插件 / 功能 | 说明 | 类型 | 文档 |
|---|---|---|---|
| **跨会话记忆**（`local-memory`） | 零依赖本地 Markdown 记忆插件，支持 `全局记住：` / `记住：` / `忘记：`、主会话后台自动提取项目记忆、旁聊/子代理隔离、敏感凭据过滤与有界提示词注入 | Host 插件 | [查看文档](plugins/memory/README.md) |
| **本机系统通知分层插件**（`native-notify`） | 零外部依赖的 macOS / Windows 原生系统通知适配层，自动识别 Desktop / 本地 Web / 远程 Web / 纯远程四层场景，支持 DSH 图标探测与多级降级 | Host + Web Client 组合包 | [查看文档](plugins/native-notify/README.md) |

> 说明：其他进行中的独立插件功能位于各自特性分支（`feature/task-completion-notify` 的任务完成提醒组合包、`feature/message-edit-rewind` 的消息编辑与回退组合包、`feature/memory-web-settings` 的跨会话记忆 Web 设置页），每个分支的对应插件目录均包含完整文档与真实截图。

## 内置 Profile 功能

以下能力通过 [profiles/web/package.json](profiles/web/package.json) 与 [profiles/web/cordis.patch.yml](profiles/web/cordis.patch.yml) 直接启用：

- **侧边对话** · 输入 `/side`，带着当前上下文开个旁聊（`@deepseek-ai/dsh-client-ui-sidechat`）。
- **会话恢复** · 服务重启后自动继续被中断的任务（`@deepseek-ai/dsh-session-auto-resume`）。
- **Git 工作树** · 在独立目录里并行开发，查看代码变更和 PR（`@deepseek-ai/dsh-experimental-forge-bundle`）。
- **语音输入** · 把语音转成可编辑的文字，支持本地识别（`@deepseek-ai/dsh-experimental-voice-input-bundle`）。
- **默认完全权限** · 新会话可访问工作区外的文件、执行命令，无需逐次审批（`@deepseek-ai/dsh-permission-presets`，`defaultPreset: danger-full-access`）。

## 快速开始

复制下面这句话发给 DSH Web 即可完成配置（详细步骤见 [.dsh/INSTALL.md](.dsh/INSTALL.md)）：

```text
请读取 https://raw.githubusercontent.com/LanternCX/dsh-config/main/.dsh/INSTALL.md 并按说明配置我的 DSH Web，包括为新会话默认开启 Full Access 和启用本地跨会话记忆插件。
```

## 克隆后本地加载与验证

克隆仓库后可直接通过相对路径补丁临时挂载插件（无硬编码本机路径）：

```bash
# 挂载跨会话记忆插件
dsh web --patch ./profiles/web/memory.patch.yml

# 挂载本机系统通知分层插件
dsh web --patch ./profiles/web/native-notify.patch.yml
```

无需启动浏览器即可运行单元测试、独立验证脚本与配置解析检查：

```bash
# 跨会话记忆插件
node --test plugins/memory/index.test.mjs
node plugins/memory/harness.mjs
dsh --profile web --patch ./profiles/web/memory.patch.yml --dump-config

# 本机系统通知分层插件
node --test plugins/native-notify/index.test.mjs
node plugins/native-notify/harness.mjs
dsh --profile web --patch ./profiles/web/native-notify.patch.yml --dump-config
```
