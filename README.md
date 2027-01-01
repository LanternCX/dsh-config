# dsh-config

我的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web 与 Desktop 版自用配置。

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
- **[工作树工作流](plugins/worktree-flow/README.md)** · 对齐 Codex 桌面端的 Git 工作树体验，支持新会话默认隔离、输入框底部状态与快速切换，以及工作区未提交变更与分支对比分离。
- **[进度更新](plugins/codex-progress-updates/README.md)** · 对齐 Codex 的进度汇报习惯，多步骤任务开始前先简短说明，长任务中持续同步进展与下一步且不中断执行。

## 快速开始

### 配置 Web 版

复制下面这句话发给 DSH：

```text
请读取 https://raw.githubusercontent.com/LanternCX/dsh-config/main/.dsh/INSTALL.md 并按说明配置我的 DSH Web，安装跨会话记忆、消息编辑与回退、任务完成提醒、强制打断对话、快捷命令面板、快捷键方案、工作树工作流和进度更新插件，并为新会话默认开启 Full Access。
```

### 配置 Desktop 版

复制下面这句话发给 DSH：

```text
请读取 https://raw.githubusercontent.com/LanternCX/dsh-config/main/.dsh/INSTALL.md 并按说明配置我的 DSH Desktop，保留桌面端官方和已有配置，安装跨会话记忆、消息编辑与回退、任务完成提醒、强制打断对话、快捷命令面板、快捷键方案、工作树工作流和进度更新插件，并为新会话默认开启 Full Access。
```
