# dsh-config

我的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 版自用配置。

## 功能

- **侧边对话** · 输入 `/side`，带着当前上下文开个旁聊。
- **会话恢复** · 服务重启后自动继续被中断的任务。
- **Git 工作树** · 在独立目录里并行开发，查看代码变更和 PR。
- **语音输入** · 把语音转成可编辑的文字，支持本地识别。
- **默认完全权限** · 新会话可访问工作区外的文件、执行命令，无需逐次审批。
- **跨会话记忆** · 零依赖本地 Markdown 记忆插件（`plugins/memory/index.mjs`），支持 `全局记住：` / `记住：` / `忘记：`、普通主会话完成轮次后的后台自动项目提取、旁聊与子代理隔离、敏感凭据过滤、原子持久化及有界提示词注入。
- **消息编辑 / 回退** · 零依赖 Host 命令与事件核心插件（`plugins/message-edit-rewind/index.mjs`），支持 `/rewind`、`/rewind list`、`/edit`，通过创建截断后的 fork 会话实现安全回退与重发（详见 [plugins/message-edit-rewind/README.md](plugins/message-edit-rewind/README.md) 中的公开 API 限制说明）。

## 快速开始

复制下面这句话发给 DSH Web 即可完成配置。

```text
请读取 https://raw.githubusercontent.com/LanternCX/dsh-config/main/.dsh/INSTALL.md 并按说明配置我的 DSH Web，包括为新会话默认开启 Full Access 和启用本地跨会话记忆插件。
```

## 克隆后本地加载与验证

克隆仓库后可直接通过相对路径补丁挂载记忆插件（无硬编码本机路径）：

```bash
dsh web --patch ./profiles/web/memory.patch.yml
```

无需启动浏览器即可运行单元测试与独立验证脚本：

```bash
node --test plugins/memory/index.test.mjs
node plugins/memory/harness.mjs
dsh --profile web --patch ./profiles/web/memory.patch.yml --dump-config
```
