# codex-progress-updates 安装与技术文档

面向 DSH Web / Desktop 的极简 Host-only 提示词插件组合包（`dsh-plugin-codex-progress-updates`）。无前端 UI、无配置项，用更明确的 Codex 风格进度更新指引替换官方默认进度提示。

功能概览见 [README.md](./README.md)。

## 安装与启用方式

> 版本门禁：精确支持的上游 DSH 版本与适用 profile 以 [`.dsh/compat.json`](../../.dsh/compat.json) 和本插件 [`package.json`](./package.json) 的 `dshCompat` 为准（完整 tag 定位与跨端安装流程见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)）。安装前必须先执行 `node .dsh/preflight.mjs --profile <profile>`（`<profile>` 为 `web` 或 `desktop`），版本不匹配或无法识别时立即中止，禁止执行 `dsh plugin add` 或修改目标 profile。通过后确认 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 存在并备份 `package.json`、`cordis.patch.yml` 及锁文件；不要改动未请求的另一端 profile、覆盖模型凭据或改变已有会话权限。

### 作为 DSH 组合包安装

插件包含 3 个运行文件：`package.json`、`cordis.patch.yml`、`index.mjs`。

**在线安装（无本地仓库时）**：

1. 先按 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md) 定位并切换到匹配本机 DSH 版本的不可变 tag `<tag>`，再以 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/plugins/codex-progress-updates/` 为根，下载以下 3 个文件并保存到本机目录（如 `${DSH_HOME:-$HOME/.dsh}/plugins/codex-progress-updates/`）：
   - `package.json`
   - `cordis.patch.yml`
   - `index.mjs`
2. 执行安装命令（`<profile>` 为 `web` 或 `desktop`）：

```bash
dsh plugin --profile <profile> add <本地 plugins/codex-progress-updates 目录路径>
```

**从已克隆仓库安装**：

```bash
dsh plugin --profile <profile> add ./plugins/codex-progress-updates
```

安装后，`package.json` 通过 `dsh.bundle.patch`（`./cordis.patch.yml`）自动写入依赖、加入 `dsh.profile.bundles`，并在加载时挂载 Host 插件（`id: codex-progress-updates`）。

> 注意：不要再在本机 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>/cordis.patch.yml` 中手动 `insert` `id: codex-progress-updates`，否则会与组合包自带的 `cordis.patch.yml` 重复挂载；若此前存在旧的手动条目，请先移除。对应 Profile 清单参考 [profiles/web/package.json](../../profiles/web/package.json) 与 [profiles/desktop/package.json](../../profiles/desktop/package.json)。

### 折叠中间进度更新（配合 DSH 原生设置）

本插件仅负责提示词；任务完成后将阶段回复随工作过程折叠由 DSH 原生配置 `ui-chat.foldedReplies: final` 控制。仓库的 [profiles/web/cordis.patch.yml](../../profiles/web/cordis.patch.yml) 与 [profiles/desktop/cordis.patch.yml](../../profiles/desktop/cordis.patch.yml) 已默认配置；单独手动安装时，可在目标 profile 的 `cordis.patch.yml` 中加入以下条目（或在原生设置中将折叠回复设为「仅最终回答」）：

```yaml
- id: ui-chat
  name: "@deepseek-ai/dsh-client-ui-chat"
  config:
    foldedReplies: final
```

## 技术原理

- 插件仅注入公开服务 `systemPrompt`，通过公开 `system-prompt/assemble` waterfall 监听系统提示词组装结果，不依赖任何私有字段，也不修改或禁用官方 `@deepseek-ai/dsh-progress-updates` 包。
- 每次组装时，若结果中存在活跃（`retire !== true`）的 `behavior:progress-updates` section，则将其 `text` 替换为 Codex 风格的进度更新提示（并设 `interpolate: false`），保留原有 `order`（`100`），且不改动其它 section、context 或变量。
- **预设兼容**：DSH 的 Standard / PTC / Cordis 预设默认挂载官方 `progress-updates`，本插件自动生效且不重复；Chat / Minimal 预设未挂载该 section，本插件不额外注入，保持原样。
- **卸载恢复**：卸载插件后 Cordis 自动移除 waterfall 监听，下一次组装自动恢复官方原文本。

## 验证与卸载

1. 确认 `id: codex-progress-updates` 仅挂载一次（Web 版）：

```bash
dsh --profile web --dump-config | grep -n "id: codex-progress-updates"
```

2. 运行单元测试：

```bash
node --test plugins/codex-progress-updates/index.test.mjs
```

3. 卸载（如需回滚）：

```bash
dsh plugin --profile <profile> remove dsh-plugin-codex-progress-updates
```
