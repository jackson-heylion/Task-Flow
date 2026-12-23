# 交付看板

按[开工核对](../references/starting.md)找回原工作区。旧版 JSON 仍可读取，已有详情的快照应完整刷新。

**日常使用只需 [index.html](index.html)。** 下载后用浏览器打开，首次展示虚构示例。点「新建任务」，选本地或云效；保存时示例自动退出。打开任务可编辑，桌面也能拖到其他阶段。手机上按阶段纵向浏览，不必拖动。所有操作只记录进度，不执行 Git、创建 MR 或发布。

| 需要做什么 | 怎么做 |
| --- | --- |
| 自己记任务，不用云效 | 选「本地」，填唯一任务名和标题。按需补下一步、阻塞原因和仓库。 |
| 跟进已有云效工单，但没接工具 | 选「云效」，填已核实的组织 ID、项目 ID、工作项 ID，直链可选。显示「仅关联」，不猜工单状态。 |
| 按云效的最新记录跟进 | 由已授权的云效工具读取，再按下文刷新快照。**云效原状态与本地交付阶段是两回事**，例如工单仍在「处理中」，代码可能已进入「待验收」。 |
| 快速看问题 | 「需跟进」列出阻塞项、自动检查（CI）失败或有云效核对提示的任务（包括已归档），以及审核中仍缺检查通过或合并申请（MR）记录的任务。展开卡片逐仓看详情。保存后筛选不变；若不再匹配，点「查看任务」看刚保存的内容。 |
| 换设备或浏览器 | 「导出」保存**全部**任务的 JSON。在新设备打开同一 HTML，导入并确认。导入会替换当前看板；有旧数据可先导出。示例导出仅供参考。 |

**提测直合怎么记？** 每仓只记当前目标。已合入测试等验收，填测试目标、已核实的提交号和 CI，没开 MR 就选「无 MR」（`none`），放在「待验收」，不用拖进「审核中」。转生产前在交接摘要保留测试记录，沿用原任务分支，更换目标并重新核实版本、检查和 MR。生产直合后按实际进度归档，别把直合记成 MR 已合并。看板角色不证明合并权限，分支约定见[首次设置](../references/project-setup.md)。

浏览器可能限制本地文件缓存，移动 HTML、清缓存或退出隐私模式都可能丢失记录。**导出的 JSON 才是可迁移备份**，请确认下载完成。只在可信设备打开看板和快照，不要依赖手机文件预览器执行脚本。数据是明文，请保存在仓库外，不填令牌、口令、个人隐私或内部日志。

## 让 AI 跟进同一张卡

> 用 Task Flow 继续「商品有货筛选」，写进我上次选的看板。现在还没到我验收，先记下一步。

- 先找你指定的仓外 JSON。如之前只在浏览器里编辑，先导出并选定那个文件；没有看板且允许新建时，默认用 `~/.task-flow/board.json`。不知道该用哪个，就说「未登记」或请你选，不另开一张同名卡。电脑换了要带原 JSON。
- 已核实任务与分支后，AI 用下方命令登记，并读回结果。同编号、同仓库和同分支不会重复建卡。老卡、移动工作区或换电脑时，先核实原仓库和原草稿，再用 `--bind-repo` 重新登记；同名同分支不能当成同一个仓。确实是同一任务要加入另一个仓库，登记时明确加 `--add-repo`。阻塞、阶段变化和交接时更新下一步；正常讨论不写。
- 写的是本机文件，不是一直运行的聊天监听。浏览器双击版的缓存不会跟着变；用下节的「本机监看」自动读同一个文件，或重新导入。没有看板文件时，示例不是实际进度。

给 AI 或研发（Python 3.9+）。现有看板每条加 `--board <仓外 JSON>`，也可通过 `TASK_FLOW_BOARD` 指向同一文件。以下任务和路径是例子。

```sh
python3 -B /path/to/task-flow/board/track.py start --id SHOP-42 --title '商品有货筛选' --repo /path/to/worktree --repo-name shop-web
python3 -B /path/to/task-flow/board/track.py status --id SHOP-42
python3 -B /path/to/task-flow/board/track.py update --id SHOP-42 --next '继续核对筛选后是否保留商品分类'
python3 -B /path/to/task-flow/board/track.py update --id SHOP-42 --stage preview --trial-ready --repo /path/to/worktree --repo-name shop-web --next '产品在测试页打开有货筛选，应隐藏缺货商品并保留当前分类'
```

原卡用 `record --kind decision` 记范围和验收方法，用 [`record --kind check`](#流程日志和复盘) 记结果。点名入口没测完就留在开发中，`--next` 写待补项。受阻用 `--blocked '原因'`，解决后用 `--blocked ''` 清除。能试且正等验收才用 `--trial-ready`。

收到反馈退回开发时，用 `--stage doing` 指定实际修改仓库，先在交接里留存旧版本，再清掉该仓旧提交号、检查和审核结果，不改目标或其他仓库。约定交付确已完成才用 `--stage archived --delivery-confirmed`，写清完成范围。

云效卡先导入，执行 `start` 时补上 `--yunxiao 组织ID/项目ID/工作项ID`。待开始的卡会进入开发中，重复执行不改变后续阶段。进入待验收或归档前要有验收方法或交付回执，先解决阻塞和 CI 失败。网页归档需确认。

用下例登记已有的审核进度。改目标时旧提交、检查和 MR 会清空，换提交要重新填检查结果。每次只更新指定仓。没有真实检查结果就省略 `--ci`，没有 MR 就填 `--mr none`。命令只记本地进度。

```sh
python3 -B /path/to/task-flow/board/track.py update --id SHOP-42 --stage review --next '等待审核' --repo /path/to/worktree --repo-name shop-web --target master --commit abc1234 --ci pass --mr open --mr-url https://example.invalid/mr/1
```

**本地做完了，现在要提测？** 如果是同一需求，告诉 AI：“继续这条任务，把本地成果提测。” 已归档且有仓库交付记录的卡不能直接拖回开发，避免误用上次的检查结果。没关联仓库的普通卡仍可手动整理。

确认已获提测授权后，核对原卡记录的仓库和分支，用同一编号和原工作区加 `--stage doing --resume-delivery`，交接中写清新获准范围。原本地交付日志不变；受影响仓旧目标和旧检查不能作为本轮结论。没有新授权或属于新增需求，不续开原任务。云效卡先关联真实工单，更新本地进度时还要提供 `--yunxiao 组织ID/项目ID/工作项ID`；不建工单、不改云效状态。

## 流程日志和复盘

打开任务的「流程日志」，可看到登记、阶段变化、阻塞和返工；可导出仅包含日志的 Markdown。看板不抄业务表、聊天、分支路径、网页链接或整份交接。自动登记与手工补记均有来源，后者按补记时间排列。

验收时，别只记一句「测试通过」。把结果写进流程日志，导出的 Markdown 也能看见。示例：

- **目标环境实测**：测试站打开商品列表，选「有货」，缺货商品消失。
- **仅隔离验证**：用本地样例试过批量保存。测试站虽然版本相同，没实际保存。
- **未测及原因**：保存会通知真实用户，未获授权，不发送。

用已有的 `check` 记录即可，没有对应项就省略。交接备注不会自动写入日志。也可请 AI 补一条脱敏记录：

```sh
python3 -B /path/to/task-flow/board/track.py record --id SHOP-42 --kind check --summary '目标环境实测：测试站筛选正常。仅隔离验证：批量保存。未测及原因：真实通知未获授权。' --evidence '本地使用合成样例，未发通知'
```

仅保留最近 100 条（同一动作重复执行且内容没变，不重复记）；需要长期分析时定期导出。复盘时先找一个具体问题（例如测试通过却还不能给用户试），指出对应事件，再提一条规则或界面改动，用同样的脱敏场景验证。单次案例不是趋势。日志不自动修改 Skill，也不向云效或公网同步。补记前人工去敏，工具只拦常见链接、绝对路径、邮箱和凭据格式。无日志的旧 JSON 可直接打开；不要用不支持日志字段的旧版看板覆盖新快照。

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
2. 只保留以下字段，**不要保存原始响应**。组织、项目来自本次核实的查询范围。按[工作项详情字段](https://help.aliyun.com/zh/yunxiao/developer-reference/getworkitem)取 `id`（工作项 ID，非显示编号）、`serialNumber`、`subject`、`space.id`、`status.name`。`readAt` 是实际读取的 UTC 时间；`url` 只填已核实的工单直链，缺失则省略。可按项目规则附下方的 `details` 和 `alerts`。不同版本工具字段不同，缺项请核实，勿自动补造。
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

**合并规则**：组织＋项目＋工作项 ID 唯一匹配，只刷新工单快照和标题，保留本地备注、阶段、仓库与未返回的任务。新增项放在本地「待开始」，不是对云效状态的推断。撞上本地编号时不会覆盖，可在新条目中指定唯一的 `deliveryId`，例如 `"shop-web-42"`；以后复用该编号。身份冲突、跨项目、过期或互相矛盾的读取都不写入。直链接受 `https://devops.aliyun.com/projex/` 下的 `req`、`task` 或 `bug` 路径。可带 `project/项目ID/` 前缀，末段必须匹配内部 ID 或已核实的显示编号。旧文件中无法核对的地址应先备份并移除。字段规则与预期值由项目核实，通用导入器只检查结构与身份，未提供核对提示不表示业务字段已通过检查。

## 云效迭代

- 云效卡片直接显示迭代。选「按云效迭代筛选」能按组织、项目、迭代 ID 精确匹配，同名迭代不会混在一起；也可查「未排迭代（已核实）」和「未核实迭代或缺 ID」。本地卡在「全部迭代」仍显示；切换到本地来源会清除迭代筛选。旧的关键词搜索仍可搜名称和 ID。
- 筛选旁显示命中的已导入卡数、读取时间和满 24 小时的快照数。看板只显示本地快照，不保证覆盖整个迭代，不把未返回的旧卡删除或改成未排。刷新当前迭代后，可单独回读此前附属于该迭代、却没出现在本次结果的工单，核实是否移出。
- 构建最小读取记录时，优先将核实后的云效原生 `sprint` 置于 `items[]`，例如 `"sprint":{"id":"demo-sprint","name":"十二月第 2 迭代"}`，仍须提供 `"details":{"type":"需求"}`。只投影系统 `sprint` 的 `id`、`name`，不取同名自定义字段。确认未分配时才给 `"sprint":null`。读不到就省略；空对象、空字符串成员和未取得的成员不等于确认未排。旧投影也可用 `details.sprintId`、`details.sprint`，不要两种方式混填。
- 本地快照只保留规范化详情：`sprintId` 为字符串、`sprint` 为名称或 `null`（确认未排，不能同时带 ID）。仅有名称可以展示，但不纳入精确 ID 筛选；未提供迭代值表示本次未核实。导入新版详情时迭代值按本次读取替换，不沿用历史值。含 `sprint:null` 的新快照需用 1.9.0 或更新的看板读取。云效写操作按[单独授权流程](../references/tasks.md#云效迭代)执行。

## JSON v1（与 Skill 版本无关）

最小任务：`{"version":1,"tasks":[{"id":"SHOP-42","title":"清空关键词","stage":"preview"}]}`。UTF-8，最多 2 MiB、1000 个任务，每项最多 20 个仓库。不识别的字段或版本会拒绝，不静默删减。

- `id`：全板唯一的本地交付名，不区分大小写。`stage`：`todo / doing / preview / review / archived`。选填 `owner`、`role`（`product / dev / qa / reviewer`）、`next`、`blocked`、`updatedAt`（UTC，如 `2026-03-01T10:00:00Z`）。
- `mode`：`local`（缺省）或 `yunxiao`。本地不带云效字段。后者需要 `yunxiao` 对象，含 `organizationId / projectId / workItemId`；`url` 和 `serialNumber` 选填，有快照时同时写 `status / readAt`。
- 云效快照可带 `details`，包含 `type` 和选填的 `assignee`（负责人代号）、`parentId`、`sprintId`、`sprint`、`priority`、`system`、`source`、`smokeRejected`、`actualStart`、`actualTest`、`severity`。工时用非负数字，单位为小时，依次为组长、个人、第三方、标准预计、预计明细合计、实际投入，对应 `leaderHours / personalHours / thirdPartyHours / estimatedHours / effortHours / actualHours`。缺项省略，不能用零替代未核实。已有详情的卡应用完整字段重新读取。随详情附 `alerts` 字符串数组表示待核对项。保留本地跟进人，详情可跳转同项目父子卡。已保存新字段的看板请使用本版或更新版本读取，旧版会拒绝这些字段。
- `repos` 选填，每项必填 `name`；另可填 `branch / target / commit / url`（纯 HTTPS MR 链接，去掉凭据、查询和片段）、`ci`（`unknown / idle / queued / running / fail / pass`）、`mr`（`unknown / none / draft / open / merged / closed`）。检查必须对应当前提交，换版本重新核实。未知不是通过。工具登记的仓库另有可选 `identity` 和 `workspace` 摘要，用来辨认本机原仓库和工作区，不保存绝对路径、凭据或远程地址。旧卡可以打开，续改前按原目录重新核实绑定；含新摘要的备份请用 1.10.0 或更新版。

## 开发验收

浏览看板不需要 Node。开发者在仓库根目录、能加载 Playwright 和 Chromium 的 Node 20+ 环境运行 `node --test tests/*.test.cjs`，Python 3.9+ 可用 `PYTHON` 指定。测试使用临时 Git 仓库和合成数据，不访问云效租户。
