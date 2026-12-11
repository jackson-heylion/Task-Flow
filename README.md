# Task Flow

**One Task, One Branch, One MR.**

一个需求 · 一个任务分支 · 一个 MR。

面向 AI Coding 时代的轻量研发协作 Skill，让产品、研发、测试通过同一套任务工作流参与真实项目开发。保留现有主干、代码审核和发布流程，不引入新的长期分支或研发平台。

## 四步工作流

| 操作 | 用户做什么 | Agent 做什么 |
| --- | --- | --- |
| 开始需求 | 提供工单与需求 | 确认主干，创建或恢复任务分支 |
| 描述修改 | 自然语言描述功能 | 修改代码、运行检查、记录提交 |
| 预览功能 | 体验并反馈 | 启动预览或提供验证步骤 |
| 提交审核 | 确认提交 | 同步检查、推送任务分支、创建或更新 MR |

研发负责审核、合并及既有发布流程。产品不需要掌握 Git 命令。

```mermaid
flowchart LR
    A[开始需求] --> B[描述修改]
    B --> C[预览功能]
    C -->|继续调整| B
    C -->|确认提交| D[提交审核]
    D --> E[研发审核]
    E -->|审核反馈| B
    E -->|通过| F[既有合并与发布流程]
```

## 安装

将本仓库中的 [task-flow](task-flow/) 目录完整复制到 AI Coding 工具支持的 Skills 目录。具体安装路径按客户端配置选择。目录名保持为 `task-flow`。

```bash
git clone https://github.com/jackson-heylion/Task-Flow.git
```

Skill 遵循 [Agent Skills 规范](https://agentskills.io/specification)，不依赖特定语言、框架或 Git 托管平台。实际执行需要客户端具备仓库访问、Git 操作以及相应 MR/PR 接口权限；预览和测试使用目标项目已有能力。

## 快速开始

在项目的 AI Coding 会话中使用 task-flow：

```text
使用 task-flow 开始需求 HR-1024：
员工档案列表增加任职状态筛选。

默认选择在职员工，筛选放在部门选择框右边。

预览功能。

提交审核。
```

无需注册额外命令，也可以使用自然语言恢复任务，例如“使用 task-flow 继续 HR-1024，处理 MR 的审核意见”。

## 分支模型

以下是已有 develop 集成分支的项目示例：

```text
main                    # 既有发布主干
develop                 # 既有集成主干
task/HR-1024            # 产品、研发或测试均可参与
task/HR-1025
```

已有 feat/*、fix/* 等命名约定时继续沿用。若项目仅有 main，则以项目规则确定任务的集成目标。一个跨仓库工单可以在各仓库分别维护一个任务分支和一个 MR。

## 安全边界

- 同一任务复用原分支和 MR，不重复创建。
- 保留他人的修改和现有历史，不自动强制推送或覆盖冲突。
- 复杂冲突、远程分叉、重大风险交给研发处理。
- 测试结果和预览地址必须真实；有阻塞时不得标记正式审核就绪。
- 不自动合并、发布或绕过分支保护。

建议团队管理员配置受保护分支、必要 CI 和研发审核权限。Skill 不能替代服务端权限控制。

## 文件结构

```text
Task-Flow/
├── README.md
├── LICENSE
└── task-flow/
    └── SKILL.md
```

完整指令：[task-flow/SKILL.md](task-flow/SKILL.md)。

## License

Apache License 2.0.
