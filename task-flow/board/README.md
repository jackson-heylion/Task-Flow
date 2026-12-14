# 交付看板

**日常使用只需 [index.html](index.html)。** 下载后用浏览器打开，首次展示虚构示例。点「新建任务」，选本地或云效；保存时示例自动退出。打开任务可编辑，桌面也能拖到其他阶段。手机上按阶段纵向浏览，不必拖动。所有操作只记录进度，不执行 Git、创建 MR 或发布。

| 需要做什么 | 怎么做 |
| --- | --- |
| 自己记任务，不用云效 | 选「本地」，填唯一任务名和标题。按需补下一步、阻塞原因和仓库。 |
| 跟进已有云效工单，但没接工具 | 选「云效」，填已核实的组织 ID、项目 ID、工作项 ID 和直链。显示「仅关联」，不猜工单状态。 |
| 按云效的最新记录跟进 | 由已授权的云效工具读取，再按下文刷新快照。**云效原状态与本地交付阶段是两回事**，例如工单仍在「处理中」，代码可能已进入「待验收」。 |
| 快速看问题 | 「需跟进」列出未归档的阻塞项、自动检查（CI）失败的任务，以及审核中仍缺检查通过或合并申请（MR）记录的任务。展开卡片逐仓看详情。保存后筛选不变；若不再匹配，点「查看任务」看刚保存的内容。 |
| 换设备或浏览器 | 「导出」保存**全部**任务的 JSON。在新设备打开同一 HTML，导入并确认。导入会替换当前看板；有旧数据可先导出。示例导出仅供参考。 |

**提测直合怎么记？** 每仓只记当前目标。已合入测试等验收，填测试目标、已核实的提交号和 CI，没开 MR 就选「无 MR」（`none`），放在「待验收」，不用拖进「审核中」。转生产前在交接摘要保留测试记录，沿用原任务分支，更换目标并重新核实版本、检查和 MR。生产直合后按实际进度归档，别把直合记成 MR 已合并。看板角色不证明合并权限，分支约定见[首次设置](../references/project-setup.md)。

浏览器可能限制本地文件缓存，移动 HTML、清缓存或退出隐私模式都可能丢失记录。**导出的 JSON 才是可迁移备份**，请确认下载完成。只在可信设备打开看板和快照，不要依赖手机文件预览器执行脚本。数据是明文，请保存在仓库外，不填令牌、口令、个人隐私或内部日志。

## 实时看本机文件（可选）

在仓库外的私人目录保存 `board.json`（从本机看板导出，或用 `{"version":1,"tasks":[]}` 起步）。用 Python 3.9+ 运行以下命令，把脚本路径替换成你的实际路径。Windows 可用 `py -3` 代替 `python3`。

```sh
python3 /path/to/task-flow/board/watch.py board.json
```

打开终端打印的 `http://127.0.0.1:端口/`。服务只监听本机，不公开目录；按 Ctrl+C 停止。它不带身份验证，只适合可信、非共享的电脑。不要做公网转发。

- 该页面**只读**，每 2 秒检查指定文件，未变化不重复下载内容。切回页面时也会重新检查。文件无效或断连时会提示，保留上次成功的画面，恢复后自动刷新。
- 可以让 AI 更新同一个文件。例如：「本地管理 SHOP-42，每次交接把已核实的进度合入我指定的 `board.json`，别改其他任务。」写入前重读，保留其他任务；同一时间只用一个写入方。
- **仅监看本机文件，不是云端订阅或多机协同服务。** 双击打开的编辑页不会直接覆盖磁盘文件。要把手动修改交给监看页，先导出、核对再替换指定文件，避免拿旧副本覆盖新进度。

## 已授权云效工具：刷新一批工作项

可以对 AI 说：

> 只读云效，核对指定项目的 SHOP-42。按看板手册生成最小读取记录，在我的仓外目录预检后合入 board.json。保留本地交付阶段、备注和各仓记录，不动工单、MR 和代码。

1. 通过已接入并授权的[云效 MCP](https://github.com/aliyun/alibabacloud-devops-mcp-server) 及客户端对应 Skill，先核实组织、项目和已有工作项。可用 `search_workitems` 定位、`get_work_item` 复核，参数以实际注册的工具为准。多页时检查范围与分页；工具不可用则停在「仅关联」或旧快照，明确未刷新。
2. 只保留以下字段，**不要保存原始响应**。组织、项目来自本次核实的查询范围。按[工作项详情字段](https://help.aliyun.com/zh/yunxiao/developer-reference/getworkitem)取 `id`（工作项 ID，非显示编号）、`serialNumber`、`subject`、`space.id`、`status.name`。`readAt` 是实际读取的 UTC 时间；`url` 取已核实的工单直链，不能根据显示编号猜链接。不同版本工具字段不同，缺项请核实，勿自动补造。
3. 将最小投影保存为仓外的 `read.json`。以下全是虚构示例，**不是实际同步结果**：

```json
{
  "organizationId": "demo-org",
  "projectId": "demo-project",
  "readAt": "2026-03-01T10:00:00Z",
  "items": [{
    "id": "demo-42",
    "serialNumber": "SHOP-42",
    "subject": "无搜索结果时清空关键词",
    "space": {"id": "demo-project"},
    "status": {"name": "处理中"},
    "url": "https://devops.aliyun.com/projex/project/demo-project/req/demo-42"
  }]
}
```

4. 先预检，再将结果写入指定的**本地**文件。脚本只读写文件，无网络请求、无鉴权字段。先留备份，不要用外部编辑器并行写同一文件。导入器会以同目录的 `.board.json.task-flow.lock` 临时目录互斥写入；若进程异常退出，确认没有导入在执行后再清理对应空锁目录。

```sh
python3 -B /path/to/task-flow/board/yunxiao.py board.json read.json
python3 -B /path/to/task-flow/board/yunxiao.py board.json read.json --write
```

5. 在监看页或重新导入后按「云效」筛选，核对标题、原状态、读取时间、组织、项目和工作项。下一次刷新再次按授权读取，不能用新时间包装旧数据。若需要修改云效工单或 MR，按 [Skill](../SKILL.md) 单独确认权限、工作流和操作结果，不能靠看板拖动完成。

**合并规则**：组织＋项目＋工作项 ID 唯一匹配，只刷新工单快照和标题，保留本地备注、阶段、仓库与未返回的任务。新增项放在本地「待开始」，不是对云效状态的推断。撞上本地编号时不会覆盖，可在新条目中指定唯一的 `deliveryId`，例如 `"shop-web-42"`；以后复用该编号。身份冲突、跨项目、过期或互相矛盾的读取都不写入。当前只接受 `https://devops.aliyun.com/` 下不带账号、查询参数或片段的普通工单路径；其他域名请保留原工单，勿伪造链接。

## JSON v1（与 Skill 版本无关）

最小任务：`{"version":1,"tasks":[{"id":"SHOP-42","title":"清空关键词","stage":"preview"}]}`。UTF-8，最多 2 MiB、1000 个任务，每项最多 20 个仓库。不识别的字段或版本会拒绝，不静默删减。

- `id`：全板唯一的本地交付名，不区分大小写。`stage`：`todo / doing / preview / review / archived`。选填 `owner`、`role`（`product / dev / qa / reviewer`）、`next`、`blocked`、`updatedAt`（UTC，如 `2026-03-01T10:00:00Z`）。
- `mode`：`local`（缺省）或 `yunxiao`。本地不带云效字段。后者需要 `yunxiao` 对象，含 `organizationId / projectId / workItemId / url`；`serialNumber` 选填，有快照时同时写 `status / readAt`。
- `repos` 选填，每项必填 `name`；另可填 `branch / target / commit / url`（纯 HTTPS MR 链接，去掉凭据、查询和片段）、`ci`（`unknown / idle / queued / running / fail / pass`）、`mr`（`unknown / none / draft / open / merged / closed`）。检查必须对应当前提交，换版本重新核实。未知不是通过。

## 开发验收

用户使用不需要 Node。开发者在仓库根目录、能加载 Playwright 和 Chromium 的 Node 20+ 环境运行 `node --test tests/board.test.cjs`（Python 命令可用 `PYTHON` 指定，已有 Chromium 可设 `CHROMIUM_EXECUTABLE_PATH`）。用例使用临时目录和模拟数据，不访问云效租户，也不执行仓库操作。
