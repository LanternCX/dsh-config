# dsh-config

我的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 版自用配置与插件集合。

## 插件与独立功能总览

点击下方文档链接查看每个插件的详细说明、界面截图、配置项、安装方式、降级逻辑与测试方法：

| 插件 / 功能 | 说明 | 类型 | 文档 |
|---|---|---|---|
| **跨会话记忆**（`local-memory`） | 零依赖本地 Markdown 记忆插件，支持 `全局记住：` / `记住：` / `忘记：`、普通主会话完成轮次后的后台自动项目提取、旁聊与子代理隔离、敏感凭据过滤、原子持久化及有界提示词注入 | Host 插件 | [查看文档](plugins/memory/README.md) |
| **消息编辑 / 回退**（`message-edit-rewind`） | 支持悬停编辑、右键菜单（编辑消息 / 从此消息分叉）、原位内联编辑器、通用设置实时开关及 Host 命令 `/rewind`、`/rewind list`、`/edit`，通过安全分叉子会话实现无损回退与重发 | Host + Web Client 组合包 | [查看文档](plugins/message-edit-rewind/README.md) |

## 内置 Profile 功能

以下能力通过 [profiles/web/package.json](profiles/web/package.json) 与 [profiles/web/cordis.patch.yml](profiles/web/cordis.patch.yml) 直接启用：

- **侧边对话** · 输入 `/side`，带着当前上下文开个旁聊。
- **会话恢复** · 服务重启后自动继续被中断的任务。
- **Git 工作树** · 在独立目录里并行开发，查看代码变更和 PR。
- **语音输入** · 把语音转成可编辑的文字，支持本地识别。
- **默认完全权限** · 新会话可访问工作区外的文件、执行命令，无需逐次审批。

## 快速开始

复制下面这句话发给 DSH Web 即可完成配置（详细步骤见 [.dsh/INSTALL.md](.dsh/INSTALL.md)）：

```text
请读取 https://raw.githubusercontent.com/LanternCX/dsh-config/main/.dsh/INSTALL.md 并按说明配置我的 DSH Web，包括为新会话默认开启 Full Access 和启用本地跨会话记忆插件。
```

## 本地安装与验证

克隆仓库后可安装消息编辑与回退组合包，或通过相对路径补丁临时挂载插件：

```bash
# 安装消息编辑 / 回退组合包
dsh plugin --profile web add ./plugins/message-edit-rewind

# 临时挂载（不修改本机 profile）：
dsh web --patch ./profiles/web/memory.patch.yml
dsh web --patch ./profiles/web/message-edit-rewind.patch.yml
```

无需启动浏览器即可运行单元测试与验证脚本：

```bash
node --test plugins/memory/index.test.mjs
node plugins/memory/harness.mjs
node --test plugins/message-edit-rewind/index.test.mjs
dsh --profile web --dump-config
```
