# 安装快捷命令面板插件（`dsh-plugin-command-palette`）

仅面向 DSH Web 0.3.0-rc.4（已验证版本）。本插件为客户端优先组合包，Host 入口仅用于挂载，前端通过 DSH 原生 `shell.overlay`、`shortcuts`、`sessions`、`workspaces`、`uiWorkspace`、`layout` 与 `@deepseek-ai/dsh-client-ui-primitives/client` 实现。

## 包含文件

- `plugins/command-palette/package.json`：组合包清单，声明 `dsh.bundle.patch: "./cordis.patch.yml"` 与 `dsh.client`（`platform: "web"`）。
- `plugins/command-palette/cordis.patch.yml`：将 `id: command-palette` 挂载到 `dsh-plugin-command-palette`。
- `plugins/command-palette/index.mjs`：最小 Host 入口。
- `plugins/command-palette/client.js`：Web 客户端插件，注册快捷键与命令面板弹层。
- `plugins/command-palette/index.test.mjs`：无浏览器契约与逻辑单元测试。

## 安装步骤

1. 备份 `${DSH_HOME:-$HOME/.dsh}/profiles/web` 下的 `package.json`、`cordis.patch.yml` 及锁文件。
2. 获取插件文件：
   - 已克隆仓库时，可直接使用本地目录 `<repo>/plugins/command-palette`。
   - 在线安装时，以 `https://raw.githubusercontent.com/LanternCX/dsh-config/main/` 为根，将 `plugins/command-palette/{package.json,cordis.patch.yml,index.mjs,client.js}` 保存到 `${DSH_HOME:-$HOME/.dsh}/plugins/command-palette/`。
3. 执行安装：
   ```bash
   dsh plugin --profile web add <本地 plugins/command-palette 目录路径>
   ```
   `dsh plugin add` 会自动写入依赖并加入 `dsh.profile.bundles`。不要在本机 `cordis.patch.yml` 中再手动 `insert` `id: command-palette`，以免重复挂载。
4. 验证配置：
   ```bash
   dsh --profile web --dump-config
   ```
   确认输出中包含 `id: command-palette`（`name: dsh-plugin-command-palette`）且未重复。
5. 如服务未热加载，重启 DSH Web 并刷新浏览器页面。

## 快捷键与能力说明

- **命令 ID**：`commandPalette.open`
- **默认键位**（按平台区分，避开浏览器打印菜单冲突）：
  - `web:macos`：`⌘⇧K`（`KeyK` + `primary` + `shift`）
  - `web:windows`：`Ctrl+Shift+K`（`KeyK` + `primary` + `shift`）
  - `desktop:macos`：`⌘⇧P`（`KeyP` + `primary` + `shift`）
  - `desktop:windows` / `desktop:linux`：`Ctrl+Shift+P`（`KeyP` + `primary` + `shift`）
  - `web:linux`：因 DSH 浏览器键位白名单限制未设默认值，可在原生「快捷键」设置中自行绑定。
- **内置命令**：全部基于 DSH 0.3.0-rc.4 公开客户端 API（切换普通可用会话、新建对话、切换左侧边栏、返回当前对话、切换工作区）。

## 本地测试

```bash
node --test plugins/command-palette/index.test.mjs
```

## 临时加载（不改写本机 profile）

```bash
dsh web --patch ./profiles/web/command-palette.patch.yml
```
