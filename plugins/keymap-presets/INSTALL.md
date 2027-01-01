# 安装快捷键方案插件（`dsh-plugin-keymap-presets`）

本插件为客户端优先组合包，完全基于 DSH 公开的 `ctx.shortcuts`（`catalog`、`config`、`describeBinding`、`edit`）与 `settings.general.group.interaction.item` 槽位实现，不直接读写 `localStorage`。精确支持的上游 DSH 版本与适用 profile 以 [`.dsh/compat.json`](../../.dsh/compat.json) 和本插件 [`package.json`](./package.json) 的 `dshCompat` 为准（完整 tag 定位与跨端安装流程见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)）。

## 包含文件

- `plugins/keymap-presets/package.json`：组合包清单，声明 `dsh.bundle.patch: "./cordis.patch.yml"` 与 `dsh.client`（`platform: "web"`）。
- `plugins/keymap-presets/cordis.patch.yml`：将 `id: keymap-presets` 挂载到 `dsh-plugin-keymap-presets`。
- `plugins/keymap-presets/index.mjs`：最小 Host 入口。
- `plugins/keymap-presets/client.js`：Web 客户端插件，提供数据驱动三套预设表、两阶段事务切换与失败回滚。
- `plugins/keymap-presets/index.test.mjs`：无浏览器单元测试。

## 安装步骤

1. 执行版本预检（`<profile>` 为 `web` 或 `desktop`）：
   ```bash
   node .dsh/preflight.mjs --profile <profile>
   ```
   若预检失败（版本不匹配或无法识别），立即中止安装，不要执行 `dsh plugin add` 或修改目标 profile。
2. 备份 `${DSH_HOME:-$HOME/.dsh}/profiles/<profile>` 下的 `package.json`、`cordis.patch.yml` 及锁文件。
3. 获取插件文件：
   - 已克隆仓库时，可直接使用本地目录 `<repo>/plugins/keymap-presets`。
   - 在线安装时，先按 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md) 定位匹配本机 DSH 版本的不可变 tag `<tag>`，再以 `https://raw.githubusercontent.com/LanternCX/dsh-config/<tag>/` 为根，将 `plugins/keymap-presets/{package.json,cordis.patch.yml,index.mjs,client.js}` 保存到 `${DSH_HOME:-$HOME/.dsh}/plugins/keymap-presets/`。
4. 执行安装：
   ```bash
   dsh plugin --profile <profile> add <本地 plugins/keymap-presets 目录路径>
   ```
   `dsh plugin add` 会自动写入依赖并加入 `dsh.profile.bundles`。不要在本机 `cordis.patch.yml` 中再手动 `insert` `id: keymap-presets`，以免重复挂载。
5. 验证配置：
   ```bash
   dsh --profile web --dump-config
   ```
   确认输出中包含 `id: keymap-presets`（`name: dsh-plugin-keymap-presets`）且未重复（Desktop 版验证方式见 [`.dsh/INSTALL.md`](../../.dsh/INSTALL.md)）。
6. 如服务未热加载，重启 DSH Web 并刷新浏览器页面（Desktop 版重启桌面应用）。

## 预设映射与 Web 适配说明

- **支持的三套预设**：`dsh`（DSH 经典键位，重置映射项为官方默认）、`vscode`（VS Code / Codex）、`jetbrains`（JetBrains）。
- **Web 端自动适配边界**：
  - DSH 的 `isWebBindingAllowed()` 在 Web 端禁止大多数单修饰键 `Mod+<字母>`（如 `⌘P`/`⌘B`/`⌘N`/`⌘O`/`⌘W`），同时 Chrome 会拦截 `Mod+Shift+P`（打印）、`Mod+Shift+N/T/W/R`、`Mod+Alt+I/J/C/L/F`。
  - 因此 Web 端映射统一将单修饰键升维到 `Mod+Alt+<键>` 或 `Mod+Shift+<安全键>`（例如 `commandPalette.open` 在 Desktop 为 `Mod+Shift+P`，在 Web 为 `Mod+Shift+K`；JetBrains 下 `sidebar.left.toggle` 在 Desktop 为 `Mod+1`，在 Web 为 `Mod+Shift+1`）。
  - 在 `web:linux` 等白名单受限平台，切换前会经 `describeBinding()` 预检，自动跳过不支持或与第三方未映射插件冲突的条目并提示跳过数量。
- **事务与回滚**：切换预设时先通过 `ctx.shortcuts.edit({ type: 'set', id, binding: null }, revision)` 清理将变更的映射项以避免键位互换触发 `displaced` 冲突，再按最新 `revision` 顺序写入目标键位；任意步骤失败时自动回滚至切换前状态。

## 本地测试

```bash
node --test plugins/keymap-presets/index.test.mjs
```

## 临时加载（不改写本机 profile）

```bash
dsh web --patch ./profiles/web/keymap-presets.patch.yml
```
