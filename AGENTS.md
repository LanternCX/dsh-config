# 仓库协作规则

## Git 合并策略

- `main` 保持线性历史，禁止创建 merge commit。
- 小型改动、已有单一清晰提交的 PR 使用 **Rebase and Merge**。
- 较大改动、包含多个中间提交的 PR 使用 **Squash and Merge**。
- 已合并的 HEAD 分支可以删除；`main` 禁止强推和直接推送，所有改动通过 PR 合入。
