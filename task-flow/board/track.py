"""在指定的仓外看板登记实际任务；不推代码、不写云效。Python 3.9+。"""

import argparse
import hashlib
import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from history import MANUAL_KINDS, log_event, validate_history
from store import exclusive_writer, fields, require, text, write_board
from watch import snapshot
from yunxiao import key, validate_source

STAGES = {
    "todo": "待开始", "doing": "开发中", "preview": "待验收",
    "review": "审核中", "archived": "已归档",
}


def board_path(source, write):
    default = Path.home() / ".task-flow" / "board.json"
    path = Path(source or os.environ.get("TASK_FLOW_BOARD") or default).expanduser().absolute()
    require(path.suffix.lower() == ".json" and not path.is_symlink(), "请指定非链接的 .json 看板文件")
    require(not any((p / ".git").exists() or ((p / "HEAD").is_file() and (p / "objects").is_dir())
                    for p in path.resolve().parents), "看板请放在 Git 仓库外")
    if write and path.parent == default.parent:
        path.parent.mkdir(mode=0o700, exist_ok=True)
        require(not path.parent.is_symlink() and not path.parent.stat().st_mode & 0o077, "默认看板目录须为本人私有（0700）")
    return path


def git_read(repo, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")
    return subprocess.run(["git", "-C", str(repo), "-c", "core.fsmonitor=false", *args], env=env,
                          stdin=subprocess.DEVNULL, capture_output=True, text=True,
                          errors="surrogateescape", check=True, timeout=5).stdout.rstrip("\n")


def repo_identity(repo):
    # Different worktrees of one repo share this identity; another clone does not.
    worktree = Path(repo).expanduser().resolve(strict=True)
    common = (worktree / git_read(worktree, "rev-parse", "--git-common-dir")).resolve(strict=True)
    info = common.stat()
    identity_prefix = f"task-flow-local-repo-v1\0{info.st_dev}\0{info.st_ino}\0"
    return hashlib.sha256(identity_prefix.encode() + os.fsencode(common)).hexdigest()


def workspace_identity(repo):
    worktree = Path(git_read(repo, "rev-parse", "--show-toplevel")).resolve(strict=True)
    git_dir = Path(git_read(worktree, "rev-parse", "--absolute-git-dir")).resolve(strict=True)
    stat = git_dir.stat()
    prefix = f"task-flow-worktree-v1\0{stat.st_dev}\0{stat.st_ino}\0"
    return hashlib.sha256(prefix.encode() + os.fsencode(git_dir) + b"\0" + os.fsencode(worktree)).hexdigest()


def reserved_branch(branch, extra=()):
    common = {"main", "master", "develop", "development", "stg", "staging", "test", "qa", "prod", "production"}
    return branch.lower() in common or branch in extra


def branch_owner(tasks, branch, identity, task_id, alias):
    return next((t["id"] for t in tasks if t["id"].lower() != task_id.lower()
                 for r in t.get("repos", []) if r.get("branch") == branch
                 and (r.get("identity") == identity or (not r.get("identity") and r["name"].lower() == alias.lower()))), None)


def repo_info(repo):
    try:
        worktree = Path(repo).expanduser().resolve(strict=True)
        ref = git_read(worktree, "symbolic-ref", "--quiet", "HEAD")
        require(ref.startswith("refs/heads/"), "HEAD 没有指向本机任务分支")
        branch = text(ref[len("refs/heads/"):], 160)
        return branch, repo_identity(worktree), workspace_identity(worktree)
    except (subprocess.SubprocessError, OSError) as error:
        raise ValueError("无法核实分支和仓库；请检查工作区（不能是 detached HEAD）") from error


def read_board(path):
    if not path.exists():
        return None, {"version": 1, "tasks": []}
    original = snapshot(path)
    data = json.loads(original.decode("utf-8-sig"))
    require(isinstance(data, dict) and data.get("version") == 1 and not data.get("sample")
            and isinstance(data.get("tasks"), list) and len(data["tasks"]) <= 1000, "请选择正式看板，不使用示例数据")
    names, linked = set(), set()
    for entry in data["tasks"]:
        fields(entry, "id title mode stage repos next blocked owner role updatedAt yunxiao history")
        if "history" in entry:
            validate_history(entry["history"])
        name = text(entry.get("id"), 64).lower()
        require(name not in names and entry.get("stage") in STAGES, "看板任务编号重复或阶段无效")
        mode = entry.get("mode", "local")
        require(mode in ("local", "yunxiao") and (mode == "yunxiao") == ("yunxiao" in entry),
                "看板管理方式或云效关联无效")
        names.add(name)
        if mode == "yunxiao":
            source = entry["yunxiao"]
            ref = validate_source(source)
            require(ref not in linked, "同一云效工单重复登记")
            linked.add(ref)
        repos = entry.get("repos", [])
        require(isinstance(repos, list) and len(repos) <= 20, "仓库信息格式无效")
        aliases = set()
        for repo in repos:
            fields(repo, "name branch target commit ci mr url identity workspace")
            for binding in ("identity", "workspace"):
                if binding in repo:
                    require(isinstance(repo[binding], str) and re.fullmatch(r"[0-9a-f]{64}", repo[binding]),
                            "看板的工作区绑定格式无效")
            if "workspace" in repo:
                require(repo.get("identity") and repo.get("branch"), "工作区绑定缺少原仓库或任务分支")
            alias = text(repo.get("name"), 100).lower()
            require(alias not in aliases, "同一任务有重复仓库名")
            aliases.add(alias)
    return original, data


def run(args):
    writing = args.action != "status"
    path = board_path(args.board, writing)
    name = text(args.id, 64).lower()
    if not writing:
        _, data = read_board(path)
        match = next((t for t in data["tasks"] if t["id"].lower() == name), None)
        return describe(path, match) if match else ("未登记：" + str(path), 1)
    repo_path, repo_name = getattr(args, "repo", None), getattr(args, "repo_name", None)
    require(bool(repo_path) == bool(repo_name), "--repo 和 --repo-name 请一起填写")
    require(args.action != "start" or repo_path, "登记任务时请指定实际任务工作区和仓库名")
    require(not getattr(args, "add_repo", False) or repo_path, "增加仓库时请指定实际任务工作区")
    require(not getattr(args, "bind_repo", False) or repo_path, "确认仓库绑定时请指定实际任务工作区")
    # A new task never inherits a title or an environment branch from Git.
    branch, identity, workspace = repo_info(repo_path) if repo_path else (None, None, None)
    trimmed = False
    with exclusive_writer(path):
        before, data = read_board(path)
        tasks = data["tasks"]
        index = next((i for i, t in enumerate(tasks) if t["id"].lower() == name), None)
        if index is None:
            require(args.action == "start" and args.title and not args.yunxiao,
                    "看板未登记：本地任务用 start 并指定标题；云效先关联已有工单")
            require(len(tasks) < 1000, "看板最多 1000 项")
            previous = None
            task = {"id": args.id, "title": text(args.title, 160), "mode": "local", "stage": "doing"}
        else:
            previous = tasks[index]
            task = dict(previous)
            if task.get("mode", "local") == "yunxiao":
                require(args.yunxiao and tuple(args.yunxiao.split("/")) == key(task["yunxiao"]),
                        "已有云效卡，请核对并明确组织/项目/工作项；不能覆盖其关联")
            else:
                require(not args.yunxiao, "本地任务不能改绑云效")
            title = getattr(args, "title", None)
            require(not title or title == task["title"], "同编号对应不同标题，请先核对任务")
        repo_index = None
        if branch:
            repo = text(repo_name, 100)
            repos = list(task.get("repos", []))
            repo_index = next((i for i, r in enumerate(repos) if r["name"].lower() == repo.lower()), None)
            if (repo_index is None or not repos[repo_index].get("branch") or args.action == "start"
                    or args.add_repo or args.bind_repo or getattr(args, "stage", None) == "doing"):
                require(not reserved_branch(branch, args.environment), "团队共用分支不能登记为任务工作区")
                require(not branch_owner(tasks, branch, identity, args.id, repo), "这个工作区已被另一张任务占用")
            if args.action == "start":
                require(task["stage"] != "archived", "已归档任务不能重开；同一成果后续交付请核对续交付流程")
            if args.action == "update" and args.resume_delivery:
                require(repo_index is not None and repos[repo_index].get("branch"),
                        "续接前请先核对原仓库与已登记分支，不能在续接时补建仓库或分支")
            if repo_index is None:
                require(not repos or args.add_repo, "任务已有其他仓库；请核对是否为同一任务，确认后加 --add-repo")
                require(len(repos) < 20, "每项任务最多 20 个仓库")
                repo_index = len(repos)
                repos.append({"name": repo, "branch": branch, "identity": identity, "workspace": workspace})
                if previous and len(repos) > 1:
                    trimmed |= log_event(task, "decision", "同一任务增加了一个已核对的仓库")
            else:
                found = repos[repo_index]
                require((found.get("branch") or branch) == branch, "工作区与已登记分支不同，请先核对")
                bound = found.get("identity")
                require(bound == identity or args.bind_repo,
                        "工作区不是已登记的仓库，或旧卡还未绑定。核实原仓库后，再用 --bind-repo；勿凭同名或同分支继续")
                require(found.get("workspace") == workspace or args.bind_repo,
                        "不是已登记的原工作区，或旧卡还未绑定原目录；核对原草稿后，再用 --bind-repo")
                if not found.get("branch") or bound != identity or found.get("workspace") != workspace:
                    repos[repo_index] = {**found, "branch": branch, "identity": identity, "workspace": workspace}
            task["repos"] = repos
        if previous is None:
            trimmed |= log_event(task, "start", "核对实际任务分支后登记看板", evidence="读取指定工作区的 Git 分支")
        if args.action == "start" and task["stage"] == "todo":
            task["stage"] = "doing"
            trimmed |= log_event(task, "stage", "核实任务分支后开工", transition=("todo", "doing"))
        if args.action == "record":
            trimmed |= log_event(task, args.kind, args.summary, source="manual", evidence=args.evidence)
        if args.action == "update":
            prior_stage = task["stage"]
            if any((args.target, args.commit, args.ci, args.mr, args.mr_url)):
                require(repo_index is not None and args.stage != "doing" and prior_stage != "archived",
                        "记录交付信息须指定原工作区，不能与返工或恢复同时执行")
                repo = dict(task["repos"][repo_index])
                if args.target and args.target != repo.get("target"):
                    repo = {k: v for k, v in repo.items() if k not in ("commit", "ci", "mr", "url")}
                    repo["target"] = text(args.target, 160)
                if args.commit:
                    require(re.fullmatch(r"[a-fA-F0-9]{7,64}", args.commit), "请指定实际提交号")
                    if args.commit != repo.get("commit"):
                        repo.pop("ci", None)
                    repo["commit"] = args.commit
                if args.ci:
                    require(args.commit or args.ci in ("idle", "unknown"), "请明确检查对应的 --commit")
                    repo["ci"] = args.ci
                if args.mr:
                    repo["mr"] = args.mr
                    if args.mr == "none":
                        repo.pop("url", None)
                if args.mr_url:
                    require(repo.get("mr") != "none" and
                            re.fullmatch(r"https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?/[^\s\\?#@]+", text(args.mr_url, 600)),
                            "请提供不含凭据和查询参数的 HTTPS 审核链接")
                    repo["url"] = args.mr_url
                task["repos"][repo_index] = repo
            if args.stage:
                require(args.next, "切换阶段须填写下一步或交付回执")
                resume = prior_stage == "archived" and args.stage == "doing" and args.resume_delivery
                require(task["stage"] != "archived" or args.stage == "archived" or resume,
                        "任务已归档；另获授权继续同一范围时，核实原工作区后用 --resume-delivery；新范围另开")
                if args.resume_delivery:
                    require(resume and repo_index is not None,
                            "仅在原工作区对已归档的同一任务恢复下一回合交付")
                if args.stage in ("preview", "archived"):
                    blocked = task.get("blocked") if args.blocked is None else args.blocked
                    require(not blocked and not any(r.get("ci") == "fail" for r in task.get("repos", [])),
                            "仍有阻塞或 CI 失败，请核实并更新结果后再交付")
                if args.stage == "review":
                    require(repo_index is not None, "登记审核须指定实际任务工作区")
                if args.stage == "preview":
                    require(repo_index is not None and args.trial_ready
                            and all(r.get("branch") for r in task["repos"]),
                            "请核对实际任务分支，已有可试入口或复现步骤并确实等待验收才用 --trial-ready")
                if args.stage == "archived":
                    require(args.delivery_confirmed,
                            "仅当约定交付已确认完成，才用 --delivery-confirmed；自测通过或等人确认不算")
                if args.stage == "doing":
                    require(repo_index is not None or task["stage"] == "doing",
                            "开工或退回开发请指定受影响的实际工作区")
                    if repo_index is not None:
                        repo = task["repos"][repo_index]
                        old_fields = {"commit", "ci", "mr", "url"}
                        if resume:
                            old_fields.add("target")
                        cleaned = {k: v for k, v in repo.items() if k not in old_fields}
                        # Keep only the old version identifier in history; do
                        # not copy MR URLs, notes or possibly unrelated data.
                        if repo != cleaned or prior_stage in ("preview", "review"):
                            commit = repo.get("commit", "")
                            evidence = "旧提交 " + commit if isinstance(commit, str) and re.fullmatch(r"[0-9a-fA-F]{7,64}", commit) else None
                            transition = (prior_stage, "doing") if prior_stage not in ("doing", "archived") else None
                            if resume:
                                # Further delivery is not a defect or a failed review.
                                trimmed |= log_event(task, "note", "继续交付，旧检查和审核不再代表本轮", evidence=evidence)
                            else:
                                trimmed |= log_event(task, "rework", "退回开发，旧检查和审核不再代表本轮",
                                                     evidence=evidence, transition=transition)
                        task["repos"][repo_index] = cleaned
                if args.stage != prior_stage and (args.stage != "doing" or prior_stage not in ("preview", "review")):
                    summary, receipt = {
                        "doing": ("任务开始执行", None),
                        "preview": ("已提供可试方式，等待验收", "执行者已核对，不代表用户验收通过"),
                        "review": ("登记审核进度", "仅记录本地阶段，不代发合并申请"),
                        "archived": ("本次约定的交付范围已确认完成", "执行者已登记交付回执，不代表上线"),
                    }[args.stage]
                    if resume:
                        summary, receipt = "同一任务继续交付", "操作人确认已另获授权；不表示已提测或上线"
                    trimmed |= log_event(task, "stage", summary, evidence=receipt, transition=(prior_stage, args.stage))
                task["stage"] = args.stage
            if args.next:
                task["next"] = text(args.next, 600)
            if args.blocked is not None:
                was_blocked = task.get("blocked")
                if args.blocked:
                    task["blocked"] = text(args.blocked, 400)
                    if was_blocked != args.blocked:
                        trimmed |= log_event(task, "block", "阻塞情况有变化" if was_blocked else "任务已记录阻塞")
                else:
                    task.pop("blocked", None)
                    if was_blocked:
                        trimmed |= log_event(task, "clear", "任务阻塞已解除")
            if args.owner:
                task["owner"] = text(args.owner, 48)
        if task == previous:
            return describe(path, task, "无变化")
        task["updatedAt"] = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
        if index is None:
            tasks.append(task)
        else:
            tasks[index] = task
        write_board(path, before, data)
        output, code = describe(path, task, "已登记" if previous is None else "已更新")
        if trimmed:
            output += "\n流程日志已保留最近 100 条。如需完整留存，请定期导出。"
        return output, code


def describe(path, task, result="已登记"):
    line = f"{result}：{task['id']} · {STAGES[task['stage']]} · {path}"
    if task.get("yunxiao"):
        cloud = task["yunxiao"]
        line += f'\n云效：{cloud.get("status", "仅关联")} · {cloud.get("readAt", "未刷新")}'
        if cloud.get("details"):
            line += "\n" + " ".join(f"{k}={v}" for k, v in cloud["details"].items())
        if cloud.get("alerts"):
            line += "\n需核对：" + "、".join(cloud["alerts"])
    if task.get("next"):
        line += f"\n下一步 / 交接：{task['next']}"
    if task.get("blocked"):
        line += f"\n阻塞：{task['blocked']}"
    return line, 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    sub = parser.add_subparsers(dest="action", required=True)
    for action in ("status", "start", "update", "record"):
        cmd = sub.add_parser(action, allow_abbrev=False)
        cmd.add_argument("--board", help="明确选定的仓外看板；否则读取 TASK_FLOW_BOARD，再默认 ~/.task-flow/board.json")
        cmd.add_argument("--id", required=True, help="已核对的任务名或交付编号")
        if action != "status":
            cmd.add_argument("--yunxiao", help="已核实的组织/项目/工作项 ID，只跟踪已有卡")
        if action in ("start", "update"):
            cmd.add_argument("--repo", help="已核实的任务工作区")
            cmd.add_argument("--repo-name", help="看板上的仓库名，不保存本机路径")
            cmd.add_argument("--title", help="新本地任务必填；已登记标题不覆盖")
            cmd.add_argument("--environment", action="append", default=[], help="项目已确认的共用分支，可重复")
            cmd.add_argument("--add-repo", action="store_true", help="已核实是同一任务，明确加一个新仓库")
            cmd.add_argument("--bind-repo", action="store_true", help="手工核实原仓和原草稿后，才给旧卡或迁移卡绑定当前工作区")
        if action == "record":
            cmd.add_argument("--kind", choices=MANUAL_KINDS, required=True)
            cmd.add_argument("--summary", required=True, help="仅记已核对的脱敏事实；按补录时间，不伪造发生时间")
            cmd.add_argument("--evidence", help="脱敏、可复核的依据说明，不附链接或原始日志")
        if action == "update":
            cmd.add_argument("--stage", choices=("doing", "preview", "review", "archived"))
            cmd.add_argument("--target", help="当前仓库的交付目标分支")
            cmd.add_argument("--commit", help="本次核实的提交号")
            cmd.add_argument("--ci", choices=("unknown", "idle", "queued", "running", "fail", "pass"))
            cmd.add_argument("--mr", choices=("unknown", "none", "draft", "open", "merged", "closed"))
            cmd.add_argument("--mr-url", help="已核实的审核链接")
            cmd.add_argument("--resume-delivery", action="store_true",
                             help="已另获授权，继续旧卡同一范围未结束的后续交付；不代表提测或上线")
            checks = cmd.add_mutually_exclusive_group()
            checks.add_argument("--trial-ready", action="store_true", help="可试并确实在等验收，不代表已验收")
            checks.add_argument("--delivery-confirmed", action="store_true", help="本次约定的交付范围已确认完成，不代表上线")
            cmd.add_argument("--next", help="给谁、从哪试、预期结果或下一步")
            cmd.add_argument("--owner", help="已确认的负责人")
            cmd.add_argument("--blocked", help="阻塞原因；传空串清除")
    try:
        args = parser.parse_args()
        if args.action == "update":
            require(not args.resume_delivery or (args.stage == "doing" and not (args.add_repo or args.bind_repo)),
                    "--resume-delivery 必须明确恢复到开发中；先单独核实原仓库，不能顺带换仓")
            require(not args.trial_ready or args.stage == "preview", "--trial-ready 仅用于标待验收")
            require(not args.delivery_confirmed or args.stage == "archived", "--delivery-confirmed 仅用于已确认的归档")
        output, code = run(args)
    except (KeyError, TypeError, ValueError, OSError, RecursionError) as error:
        parser.error(str(error))
    print(output)
    return code


if __name__ == "__main__":
    raise SystemExit(main())
