"""根据 AI 已核对的任务线索，只读判断下一步；不理解自然语言，不切换或创建分支。"""

import argparse
import json
import subprocess
from pathlib import Path

from track import (board_path, branch_owner, git_read, read_board, repo_identity,
                   reserved_branch, workspace_identity)
from store import require, text
from yunxiao import identity, key

GIT_OPERATIONS = ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-apply",
                  "rebase-merge", "sequencer", "BISECT_START")


def result(code, action, why, **evidence):
    return {"code": code, "action": action, "why": why, **evidence}


def worktrees(repo):
    raw = git_read(repo, "worktree", "list", "--porcelain", "-z")
    rows = []
    for record in raw.split("\0\0"):
        fields = dict((k, v) for k, _, v in (line.partition(" ") for line in record.split("\0")) if k)
        if "worktree" in fields:
            rows.append(fields)
    return rows


def workspace(repo, path):
    worktree = Path(path).resolve(strict=True)
    require(worktree.samefile(git_read(worktree, "rev-parse", "--show-toplevel")), "原工作区已变化，请重新核对")
    require(repo_identity(repo) == repo_identity(worktree), "原工作区已不是同一份仓库，请重新核对")
    git_dir = Path(git_read(worktree, "rev-parse", "--absolute-git-dir"))
    busy = any((git_dir / marker).exists() for marker in GIT_OPERATIONS)
    changes = {"staged": 0, "unstaged": 0, "untracked": 0}
    raw = git_read(worktree, "status", "--porcelain=v1", "-z", "--untracked-files=normal", "--ignore-submodules=none")
    entries = iter(raw.split("\0"))
    for record in entries:
        if not record:
            continue
        x, y = record[:2]
        if (x, y) == ("?", "?"):
            changes["untracked"] += 1
            continue
        if "U" in (x, y) or x + y in ("AA", "DD"):
            busy = True
        if x != " ":
            changes["staged"] += 1
        if y != " ":
            changes["unstaged"] += 1
        if x in "RC" or y in "RC":
            next(entries, None)  # porcelain -z adds the source path after a rename/copy
    return worktree, busy, changes


def tracked_branch(repo, branch):
    names = git_read(repo, "for-each-ref", "--format=%(refname)", "refs/remotes/").splitlines()
    remotes = git_read(repo, "remote").splitlines()
    return any("refs/remotes/" + remote + "/" + branch in names for remote in remotes)


def branch_taken(repo, branch):
    def overlaps(name):
        return name == branch or name.startswith(branch + "/") or branch.startswith(name + "/")

    remote_prefixes = ["refs/remotes/" + name + "/" for name in git_read(repo, "remote").splitlines()]
    for ref in git_read(repo, "for-each-ref", "--format=%(refname)", "refs/heads/", "refs/remotes/").splitlines():
        if ref.startswith("refs/heads/") and overlaps(ref[len("refs/heads/"):]):
            return True
        if ref.startswith("refs/remotes/"):
            names = [ref[len(prefix):] for prefix in remote_prefixes if ref.startswith(prefix)]
            if any(map(overlaps, names or [ref[len("refs/remotes/"):].partition("/")[2]])):
                return True
    return False


def local_branch(repo, branch):
    try:
        git_read(repo, "show-ref", "--verify", "--", "refs/heads/" + branch)
        return True
    except subprocess.CalledProcessError as error:
        if error.returncode in (1, 128):
            return False
        raise


def check_branch(repo, branch):
    text(branch, 160)
    require(not branch.startswith(("-", "refs/")), "任务分支名无效")
    git_read(repo, "check-ref-format", "refs/heads/" + branch)
    git_read(repo, "check-ref-format", "--branch", branch)


def select_tasks(args, tasks):
    task_ids = {text(v, 64).lower() for v in args.id}
    sources = set()
    for scope in args.yunxiao:
        values = tuple(identity(v) for v in scope.split("/"))
        require(len(values) == 3, "需提供云效组织、项目和工作项内部 ID")
        sources.add(values)
    matched = [t for t in tasks if t["id"].lower() in task_ids
               or (t.get("yunxiao") and key(t["yunxiao"]) in sources)]
    misses = task_ids - {t["id"].lower() for t in matched}
    misses_cloud = sources - {key(t["yunxiao"]) for t in matched if t.get("yunxiao")}
    return matched, len(misses) + len(misses_cloud)


def plan_new(args, tasks, repo, repo_id):
    if not args.confirm_new:
        return result("ASK_NEW", "还没新开任务。", "这是可以单独交付的改动，请确认要单独做还是算在原任务里。")
    require(len(args.id) == 1 and not args.yunxiao, "确认新开后，请提供唯一的交付编号或本地任务名")
    name = text(args.id[0], 64)
    existing = next((t for t in tasks if t["id"].lower() == name.lower()), None)
    # Existing unstarted ticket/card can supply the identity of a new delivery,
    # but an existing binding or an archived/reviewing card must not be reused.
    if existing and (existing["stage"] != "todo" or existing.get("repos")):
        return result("ASK_TASK", "还没新开任务。", "这个编号已有进度或已关联工作区。请选继续原任务，或为新需求另起名字。")
    branch = args.new_branch or "task/" + name
    check_branch(repo, branch)
    if reserved_branch(branch, args.environment + ([args.test_branch] if args.test_branch else [])):
        return result("HOLD_BRANCH", "没有使用团队共用版本。", "新改动需要独立工作区，不能直接放进测试或正式版本。")
    if branch_owner(tasks, branch, repo_id, name, args.repo_name) or branch_taken(repo, branch):
        return result("HOLD_BRANCH", "没有复用或覆盖现有工作区。", "你要用的名字已被占用；请核实是否要接着做，或换个名字。")
    if not args.base_ref or not args.base_ref.startswith("refs/remotes/") or args.base_ref.endswith("/HEAD"):
        return result("HOLD_BASE", "还没建工作区。", "还没核实团队当前从哪个版本开始，请先请研发确认。")
    git_read(repo, "check-ref-format", args.base_ref)
    remotes = git_read(repo, "remote").splitlines()
    if not any(args.base_ref.startswith("refs/remotes/" + remote + "/") for remote in remotes):
        return result("HOLD_BASE", "还没建工作区。", "该起点不属于已连接的远端，请先请研发确认。")
    try:
        base = git_read(repo, "rev-parse", "--verify", "--end-of-options", args.base_ref + "^{commit}")
    except subprocess.CalledProcessError:
        return result("HOLD_BASE", "还没建工作区。", "本机找不到已确认的开发起点，先核实远端版本。")
    if existing and existing.get("yunxiao"):
        if tuple(args.new_ticket.split("/")) != key(existing["yunxiao"]):
            return result("HOLD_BINDING", "没有使用这张工单。", "请核对关联的是同一组织、项目和工单，再开始。")
    else:
        require(not args.new_ticket, "云效任务须先以准确工单关联同一张待开始的卡，不会自动建云效单")
    return result("READY_NEW", "已核实可以在单独的地方开始。", "旧改动原样保留；这里没有新建工作区，也没有改代码。",
                  task=name, branch=branch, baseRef=args.base_ref, baseSha=base)


def plan(args):
    if args.intent == "stop":
        return result("STOP", "先停下，现有改动保持原样。", "不自动删除任务、撤回提测或取消审核。")
    if args.intent == "new" and not args.confirm_new:
        return plan_new(args, [], None, None)
    path = board_path(args.board, False)
    if not path.is_file():
        return result("HOLD_BOARD", "还没开始改。", "没有找到指定的任务看板；请找回原记录，不能靠名字猜。")
    _, data = read_board(path)
    tasks = data["tasks"]
    if args.intent == "new":
        require(args.repo and args.repo_name, "请先核对仓库和项目使用的仓库名")
        repo = Path(args.repo).expanduser().resolve(strict=True)
        return plan_new(args, tasks, repo, repo_identity(repo))
    matched, missing = select_tasks(args, tasks)
    choices = [{"id": t["id"], "title": t["title"], "mode": t.get("mode", "local")} for t in matched]
    if args.intent != "continue" or len(matched) != 1 or missing:
        return result("ASK_TASK", "还没动代码。", "没有唯一可核实的原任务，请选择接着做哪一项，或确认单独做。", choices=choices)
    task = matched[0]
    if task.get("yunxiao") and "/".join(key(task["yunxiao"])) not in args.yunxiao:
        return result("HOLD_BINDING", "没有仅凭编号选云效工单。", "请先核对组织、项目和工单，再进入工作区。", choices=choices)
    if task["stage"] == "archived":
        return result("ASK_DELIVERY", "没有重开已归档任务。", "先确认是同一份成果要继续交付，还是独立的新需求。", choices=choices)
    require(args.repo and args.repo_name, "请先核对仓库和项目使用的仓库名")
    repo = Path(args.repo).expanduser().resolve(strict=True)
    repo_id = repo_identity(repo)
    bound = next((r for r in task.get("repos", []) if r["name"].lower() == args.repo_name.lower()), {})
    if not bound.get("branch") or not bound.get("workspace") or bound.get("identity") != repo_id:
        return result("HOLD_BINDING", "还没进入原工作区。", "旧卡缺少可核实的原仓库记录，或成果在另一台电脑；先找原工作区，不能凭同名继续。",
                      choices=choices)
    branch = bound["branch"]
    check_branch(repo, branch)
    if reserved_branch(branch, args.environment + ([args.test_branch] if args.test_branch else [])) or branch_owner(tasks, branch, repo_id, task["id"], args.repo_name):
        return result("HOLD_BRANCH", "没有使用这个工作区。", "它是团队共用版本，或者已被另一张任务占用，需要先核实归属。")
    if bound.get("mr") == "closed" or (bound.get("mr") == "merged"
                                        and (not args.test_branch or bound.get("target") != args.test_branch
                                             or args.test_branch.lower() in {"main", "master", "prod", "production"})):
        return result("ASK_DELIVERY", "没有接着改这份交付。", "先核实原审核是关闭、已交付，还是只送到了测试；看板快照不能代替这一步。")
    ref = "refs/heads/" + branch
    active = []
    for row in worktrees(repo):
        path = Path(row["worktree"])
        if row.get("branch") == ref:
            active.append(row)
        elif "detached" in row and path.is_dir() and "prunable" not in row:
            marker_dir = Path(git_read(path, "rev-parse", "--absolute-git-dir"))
            markers = (marker_dir / "rebase-merge" / "head-name", marker_dir / "rebase-apply" / "head-name")
            if any(m.is_file() and m.read_text().strip() == ref for m in markers):
                active.append(row)
    if len(active) > 1:
        return result("HOLD_WORKSPACE", "没有任选一个工作区。", "同一任务出现多个工作区，先核对哪处是原现场。")
    row = active[0] if active else None
    if not row or "prunable" in row or "locked" in row or not Path(row["worktree"]).is_dir():
        if row:
            why = "原工作区不可用或已锁定，先找回原现场，不能用新目录假装接上。"
        elif local_branch(repo, branch):
            why = "找到了本机记录，但没有已打开的原工作区。先确认旧草稿没有遗留，再恢复。"
        elif tracked_branch(repo, branch):
            why = "本机只有上次看到的远端分支，请先确认原电脑没有未带过去的改动。"
        else:
            why = "没有核实到原工作区或任务分支，先找交接记录。"
        return result("HOLD_WORKSPACE", "没切换，也没新建。", why, branch=branch)
    if workspace_identity(row["worktree"]) != bound["workspace"]:
        return result("HOLD_WORKSPACE", "找到同名任务分支，但没有进入它。",
                      "它现在位于另一处，不是原来登记的工作区。先找回原草稿，或核实后重新关联。", branch=branch)
    target, busy, changes = workspace(repo, row["worktree"])
    evidence = {"task": task["id"], "branch": branch, "worktree": str(target), "changes": changes}
    if busy:
        return result("HOLD_GIT", "原改动已保留，没开始改。", "原工作区有未完成的合并或冲突处理，请先解决再继续。", **evidence)
    require(git_read(target, "symbolic-ref", "--quiet", "HEAD") == "refs/heads/" + branch, "工作区已换任务，请重新核对")
    if any(changes.values()) and not args.own_draft:
        return result("HOLD_DRAFT", "找到原任务，但还没动草稿。", "请先核实这批未交付改动是否都属于同一任务；不能猜，也不会清掉。", **evidence)
    return result("READY_CONTINUE", "已找到原任务的工作区。", "这次改动沿用原任务，不另建；其他工作区的改动不会带过来。", **evidence)


def main():
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("--intent", choices=("continue", "new", "unclear", "stop"), required=True)
    cli.add_argument("--board", help="指定的仓外正式看板")
    cli.add_argument("--repo", help="已确认项目的任一工作区，只用于查找本机其他工作区")
    cli.add_argument("--repo-name", help="看板中的准确仓库名")
    cli.add_argument("--id", action="append", default=[], help="已核实候选的准确编号；可重复")
    cli.add_argument("--yunxiao", action="append", default=[], help="候选工单的组织/项目/内部 ID；可重复")
    cli.add_argument("--environment", action="append", default=[], help="已确认的共用分支短名；可重复")
    cli.add_argument("--test-branch", help="已确认的测试分支；只有核实仅合入测试后才提供")
    cli.add_argument("--own-draft", action="store_true", help="已逐项核实草稿属于原任务；不授予覆盖权限")
    cli.add_argument("--confirm-new", action="store_true", help="用户已经确认此范围单独开工")
    cli.add_argument("--new-branch", help="已核实的任务分支名")
    cli.add_argument("--base-ref", help="已核实且刚刷新过的开发起点的完整远端跟踪引用")
    cli.add_argument("--new-ticket", default="", help="复用待开始的云效卡时核实的组织/项目/工单")
    cli.add_argument("--json", action="store_true", help="为 AI 返回本机证据，不要原样发给产品")
    args = cli.parse_args()
    try:
        output = plan(args)
    except (KeyError, TypeError, ValueError, OSError, subprocess.SubprocessError, RecursionError):
        output = result("HOLD_VERIFY", "没动任何代码或任务。", "本机记录、工作区或分支无法安全核实；请先核对项目现场。")
    if args.json:
        print(json.dumps(output, ensure_ascii=False))
    else:
        print(output["action"] + "\n" + output["why"])
    return 0 if output["code"].startswith("READY_") or output["code"] == "STOP" else 1


if __name__ == "__main__":
    raise SystemExit(main())
