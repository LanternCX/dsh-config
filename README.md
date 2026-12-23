# dsh-config

我的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 与 Desktop 版自用配置。当前仅支持 **DSH `0.3.0-rc.4`**（版本清单见 [.dsh/compat.json](.dsh/compat.json)）；安装前会自动校验本机 DSH 版本，不匹配（如 `0.3.0-rc.2`）时立即中止，不修改任何 profile 或依赖。

## 功能

- **侧边对话** · 输入 `/side`，带着当前上下文开个旁聊。
- **会话恢复** · 服务重启后自动继续被中断的任务。
- **Git 工作树** · 在独立目录里并行开发，查看代码变更和 PR。
- **语音输入** · 把语音转成可编辑的文字，支持本地识别。
- **默认完全权限** · 新会话可访问工作区外的文件、执行命令，无需逐次审批。
- **[跨会话记忆](plugins/memory/README.md)** · 在不同对话之间记住个人偏好和当前项目约定，支持在「设置 → 记忆」随时开关。
- **[消息编辑与回退](plugins/message-edit-rewind/README.md)** · 在已发送的消息上悬停编辑、右键编辑或从此消息分叉，不破坏原对话历史。
- **[任务完成提醒](plugins/task-completion-notify/README.md)** · 后台任务完成后通过系统通知或页内提示提醒你回来，点击直达对应会话，支持在「设置 → 通用设置 → 通知」随时开关。
- **[强制打断对话](plugins/force-interrupt/README.md)** · 让现有「插话」模式真正立即中止当前生成或命令并马上开始新消息，排队模式保持原行为。
- **[快捷命令面板](plugins/command-palette/README.md)** · 全局快捷键随时呼出命令面板，模糊搜索并快速跳转对话、工作区或常用命令，支持在原生快捷键设置中自由修改键位。
- **[快捷键方案](plugins/keymap-presets/README.md)** · 在「设置 → 通用设置 → 交互与快捷键」一键切换 DSH 经典、VS Code / Codex 与 JetBrains 三套整套快捷键方案，兼容原生逐条改键。

## 快速开始

### 配置 Web 版

复制下面这句话发给 DSH：

```text
请读取 https://raw.githubusercontent.com/LanternCX/dsh-config/main/.dsh/INSTALL.md 并按说明配置我的 DSH Web，安装跨会话记忆、消息编辑与回退、任务完成提醒、强制打断对话、快捷命令面板和快捷键方案插件，并为新会话默认开启 Full Access。
```

### 配置 Desktop 版

复制下面这句话发给 DSH：

```text
请读取 https://raw.githubusercontent.com/LanternCX/dsh-config/main/.dsh/INSTALL.md 并按说明配置我的 DSH Desktop，保留桌面端官方和已有配置，安装跨会话记忆、消息编辑与回退、任务完成提醒、强制打断对话、快捷命令面板和快捷键方案插件，并为新会话默认开启 Full Access。
```
