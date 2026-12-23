# 开工核对

## 找到原工作区

按工单、预览、审核意见或交接查原记录。对照仓库规则、分支、提交、实际差异和工作区，不能只凭标题或当前目录认领。涉及云效时按[任务标识](tasks.md#云效工单)核实。多个候选仍难区分时，列出候选和「都不是」让用户选。

- **接续**。沿用原任务分支和同一目标的审核请求。核对已有审核的源、目标和状态，包括已关闭或合并的记录。只合入测试可继续修，已完成生产交付的后续需求另开。关闭未合并先核实是否恢复，归档后同一成果继续交付走[续交付](../board/README.md#让-ai-跟进同一张卡)。
- **新开**。排除重复，沿用工单号或自取唯一短名。按项目约定命名分支，未指定时用 `task/<短名>`。核实[开发起点](project-setup.md)的最新远程提交及分支名未被占用，跨仓共用任务标识，逐仓核对。临时插单能独立交付且归属不清时，只问是否单独做，先继续明确的部分。
- **现场不明**。核对暂存、未暂存和未跟踪文件。原目录缺失、只剩远端、合并或变基未完、冲突或草稿来源不明时，保留现场，先找回或核实。不要切走、清理、重置或搁置草稿。

## 有指定看板时

`board/dispatch.py` 只读本机 Git 和仓外 JSON，不联网，不建分支。找不到指定看板就说明未登记，先找原记录，不用空文件覆盖。已有看板按实际仓库名传参，每条共享分支各传一次 `--environment`。

```sh
python3 -B task-flow/board/dispatch.py --intent continue --id SHOP-42 \
  --board /path/to/board.json --repo /path/to/workspace --repo-name shop --environment main --json

python3 -B task-flow/board/dispatch.py --intent new --confirm-new --id member-export \
  --board /path/to/board.json --repo /path/to/workspace --repo-name shop \
  --environment main --base-ref refs/remotes/origin/main --json
```

- 续改可重复传候选。云效卡加 `--yunxiao 组织/项目/内部ID`。核实仅合入测试才加 `--test-branch`，确认全部草稿同属该任务才加 `--own-draft`。用 `READY_CONTINUE` 返回的原目录执行后续命令。
- 用户已明确单独开工才传 `--confirm-new`，不重复询问。待开始的云效卡沿用编号，加 `--new-ticket 组织/项目/内部ID`。用 `READY_NEW` 返回的提交号作为起点。

执行前复核现场未变。新任务用 `git worktree add -b` 从核实的提交创建独立仓外工作区。有看板时按[同卡登记](../board/README.md#让-ai-跟进同一张卡)绑定实际目录。绑定缺失、记录冲突或登记失败先核对，不能凭同名分支重绑、删分支或盲重试。
