# Task Flow 1.5.1｜第二轮产品验收

**32/32 通过。** [首轮](round1-acceptance.md)两处看板问题已修复，原先通过的 30 项仍通过。两轮使用同一份脚本，没有改动预期、跳过或取消用例。

|操作|首轮表现|最终版复测|
|---|---|---|
|B07 新加仓库，还没保存就把测试目标改为生产|[旧的「通过、已合并」仍在](evidence/round1/B07-change-target.png)|[任务分支保留，检查和合并申请回到「未知」](evidence/round2/B07-change-target.png)，旧提交号和链接清空。|
|B08 只看云效，搜索「筛选」，编辑下一步后保存|[条件丢失，本地和云效混在一起](evidence/round1/B08-filter.png)|[仍显示「云效」和关键词，2 项中只列出匹配的 1 项](evidence/round2/B08-filter.png)。|

**另一个问题：本机看板打开慢。** Mac 端另一次验收发现，启动只读监看时可能为查询本机名称等约 35 秒。Linux 首轮未复现这段等待。最终版启动时直接使用本机地址，省去这次查询。

- Y04：在本轮 Linux 复测中，[文件损坏时显示旧记录和提醒](evidence/round2/Y04-stale.png)，恢复后[工单变为「待复验」、提醒消失，本地仍为「待验收」](evidence/round2/Y04-refresh.png)。完整用例耗时 4.63 秒，包含两次自动刷新，不是启动时长。
- 独立补测：让本机名称查询一旦被调用就报错，确认看板和记录仍可读取。[结果通过](evidence/round2/no-reverse-dns.txt)，不计入 32 项。此项不能代替 Mac 实机复测。

**[逐项结果](evidence/round2/results.txt)**：看板 9/9、提测与审核 15/15、临时 Git 仓 4/4、云效样例 4/4。2026-12-14 18:59（北京时间），用时 13.93 秒。

**范围**：在 Linux 云电脑独立复制安装，复测前后逐文件比对一致。Chromium 143 真实操作页面，320 和 390 像素宽触屏为模拟。Git 只用临时本地仓；云效使用虚构工单和本地文件。未在本轮检查 Mac 业务仓、真实工单或账号权限，未发布。产品台词仅为推演，不计入通过率。

**复测依据**：按[首轮方法](round1-acceptance.md)，选取 Skill 文件树 `7d14afa8db2dbd0b074ae8dc6ceaf9d8134e90e0` 对应的提交（候选 `60282a4`）。两轮[测试脚本](../../tests/pm-acceptance.test.cjs)的 SHA-256 均为 `a661420b2ddcb6cfec2711ea07397409fb478cec2491ccfcb16179625e8eac23`。另在该版本运行 `node --test --test-name-pattern="without reverse DNS" tests/board.test.cjs` 复测启动问题。
