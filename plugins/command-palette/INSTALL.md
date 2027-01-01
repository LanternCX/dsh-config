# 安装快捷命令面板插件（`dsh-plugin-command-palette`）

本插件为客户端优先组合包，Host 入口仅用于挂载，前端通过 DSH 原生 `shell.overlay`、`shortcuts`、`sessions`、`workspaces`、`uiWorkspace`、`layout` 与 `@deepseek-ai/dsh-client-ui-primitives/client` 实现。精确支持的上游 DSH 版本与适用 profile 以 [`.dsh/compat.json`](../../.dsh/compat.json) 和本插件 [`package.json`](./package.json) 的 `dshCompat` 为准（完整 tag 定位与跨端安装流程见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)）。

## 包含文件

- `plugins/command-palette/package.json`：组合包清单，声明 `dsh.bundle.patch: "./cordis.patch.yml"` 与 `dsh.client`（`platform: "web"`）。
- `plugins/command-palette/cordis.patch.yml`：将 `id: command-palette` 挂载到 `dsh-plugin-command-palette`。
- `plugins/command-palette/index.mjs`：最小 Host 入口。
- `plugins/command-palette/client.js`：Web 客户端插件，注册快捷键与命令面板弹层。
- `plugins/command-palette/index.test.mjs`：无浏览器契约与逻辑单元测试。

## 安装步骤

1. 执行版本预检（`<profile>` 为 `web` 或 `desktop`）：
   ```bash
   node .dsh/preflight.mjs --profile <profile>
   ```
   若预检失败（版本不匹配或无法识别），立即中止安装，不要执行 `dsh plugin add` 或修改目标 profile。
2. 备份 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 下的 `package.json`、`cordis.patch.yml` 及锁文件。
3. 获取插件文件：
   - 已克隆仓库时，可直接使用本地目录 `<repo>/plugins/command-palette`。
   - 在线安装时，先按 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md) 定位匹配本机 DSH 版本的不可变 tag `<tag>`，再以 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/` 为根，将 `plugins/command-palette/{package.json,cordis.patch.yml,index.mjs,client.js}` 保存到 `${DSH_HOME:-$HOME/.dsh}/plugins/command-palette/`。
4. 执行安装：
   ```bash
   dsh plugin --profile <profile> add <本地 plugins/command-palette 目录路径>
   ```
   `dsh plugin add` 会自动写入依赖并加入 `dsh.profile.bundles`。不要在本机 `cordis.patch.yml` 中再手动 `insert` `id: command-palette`，以免重复挂载。
5. 验证配置：
   ```bash
   dsh --profile web --dump-config
   ```
   确认输出中包含 `id: command-palette`（`name: dsh-plugin-command-palette`）且未重复（Desktop 版验证方式见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)）。
6. 如服务未热加载，重启 DSH Web 并刷新浏览器页面（Desktop 版重启桌面应用）。

## 快捷键与能力说明

- **命令 ID**：`commandPalette.open`
- **默认键位**（按平台区分，避开浏览器打印菜单冲突）：
  - `web:macos`：`⌘⇧K`（`KeyK` + `primary` + `shift`）
  - `web:windows`：`Ctrl+Shift+K`（`KeyK` + `primary` + `shift`）
  - `desktop:macos`：`⌘⇧P`（`KeyP` + `primary` + `shift`）
  - `desktop:windows` / `desktop:linux`：`Ctrl+Shift+P`（`KeyP` + `primary` + `shift`）
  - `web:linux`：因 DSH 浏览器键位白名单限制未设默认值，可在原生「快捷键」设置中自行绑定。
- **内置命令**：全部基于 DSH 公开客户端 API（切换普通可用会话、新建对话、切换左侧边栏、返回当前对话、切换工作区）。

## 本地测试

```bash
node --test plugins/command-palette/index.test.mjs
```

## 临时加载（不改写本机 profile）

```bash
dsh web --patch ./profiles/web/command-palette.patch.yml
```
