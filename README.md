# dsh-config

DSH Web 0.3.0-rc.4 的个人配置，启用侧边对话（`/side`）、会话自动恢复、变更请求与 Git 工作树、语音输入。

## 恢复配置

先用同版本 DSH 初始化 Web，停止 Web 服务后从仓库根目录执行。以下命令适用于全新配置，已有自定义插件时请合并 `dependencies` 和 `dsh.profile.bundles`，保留原有条目。

```sh
profile="${DSH_HOME:-$HOME/.dsh}/profiles/web"
cp profiles/web/package.json "$profile/package.json"
dsh plugin --profile web install
dsh web
```

仅侧聊需额外安装。已有完整 pnpm 缓存时，可在 `install` 后加 `--offline`。离线语音识别需另行准备 SenseVoice 模型。

模型、凭据、会话和本机的 `cordis.patch.yml` 保留在本地。
