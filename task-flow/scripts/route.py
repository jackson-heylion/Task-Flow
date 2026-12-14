"""只演算交付路径。不联网、不调用 Git、不授予权限。"""

import argparse
import re


def branch_name(name):
    # 输入为已核准的短分支名，拒绝常见的远程引用、修订表达式和占位值。
    return (name not in {"", "HEAD", "@", "无"}
            and not name.startswith(("-", "refs/", "origin/"))
            and not name.endswith(".")
            and not re.search(r"[\s\x00-\x1f\x7f~^:?*\[\\]|\.\.|@\{", name)
            and all(part and not part.startswith(".") and not part.endswith(".lock")
                    for part in name.split("/")))


def route(args):
    branches = [args.production, args.task_branch, args.target]
    if args.test is not None:
        branches.append(args.test)
    if not all(map(branch_name, branches)) or args.production == args.test:
        return "HOLD", "请核实生产、测试和任务分支，使用准确的短分支名。"
    if args.target not in (args.test, args.production):
        return "HOLD", "目标未配置；没有独立测试分支时也不能改投生产。"
    if args.task_branch in (args.test, args.production):
        return "HOLD", "请使用原任务分支，不能从环境分支整体合入。"
    if args.gate == "blocked":
        return "HOLD", "先解决权限、冲突或检查阻塞。"

    production = args.target == args.production
    if args.intent == "review" or args.gate == "review":
        return "REVIEW", "按目标提审，不直接合并。"
    if production and (args.role != "lead" or args.gate == "unknown"):
        return "REVIEW", "生产需研发审核，不能代产品直接合入。"
    if args.gate == "unknown":
        return "HOLD", "先核实项目规则与测试合并权限。"
    if args.gate == "mr":
        return "MR", "平台要求经 MR 合并，不另加人工审核。"
    if production:
        return "PROD_DIRECT", "主开发可按生产流程直合，不额外提审。"
    return "TEST_DIRECT", "可直合提测，保留任务分支。"


def main():
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("--production", required=True, help="已确认的生产分支")
    test = cli.add_mutually_exclusive_group(required=True)
    test.add_argument("--test", help="已确认的测试分支")
    test.add_argument("--no-test", action="store_true", help="已明确没有独立测试分支")
    cli.add_argument("--task-branch", required=True, help="已核实的本任务分支，不是环境分支")
    cli.add_argument("--target", required=True, help="本次请求的目标分支")
    cli.add_argument("--intent", choices=["merge", "review"], required=True, help="合并或只提审")
    cli.add_argument("--role", choices=["lead", "product", "other", "unknown"], default="unknown",
                     help="发起人身份：已核实的主开发、产品、其他或未知")
    cli.add_argument("--gate", choices=["direct", "mr", "review", "blocked", "unknown"], default="unknown",
                     help="取项目、平台、已有 MR 的最严限制：可直合、须经 MR、须人工审核、阻塞或未知")
    code, reason = route(cli.parse_args())
    print(code, "仅为流程建议，非授权或执行结果。", reason)
    return int(code == "HOLD")


if __name__ == "__main__":
    raise SystemExit(main())
