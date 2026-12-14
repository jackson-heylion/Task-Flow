"""流程日志只保存精简、经核对的事件；不复制业务字段或聊天内容。"""

import re
from datetime import datetime, timezone

from store import fields, require, text

HISTORY_LIMIT = 100
KINDS = ("start", "stage", "block", "clear", "check", "decision", "rework", "note")
MANUAL_KINDS = ("check", "decision", "rework", "note")
STAGES = ("todo", "doing", "preview", "review", "archived")

# An extra guard, not a promise to identify all confidential material. Do not
# feed raw chats/logs to this interface. The command author must de-identify.
PRIVATE = re.compile(
    r"(?<![a-z0-9_])(?:https?|file|ftp|ssh|s3)://"
    r"|(?:^|[^A-Za-z0-9_/])(?:~[/\\]|/[A-Za-z0-9_.\u0080-\uffff]|[A-Za-z]:[/\\]|\\\\)"
    r"|(?:(?<![a-z0-9_])(?:authorization|api[ _-]?key|secret|token|password|passwd|access[ _-]?key)|令牌|口令|密码|密钥)\s*[:=：]"
    r"|(?<![a-z0-9_])bearer\s+[-a-z0-9._~+/]+=*"
    r"|(?<![a-z0-9_])(?:sk|ghp|gho|glpat|xox[baprs])[-_][a-z0-9_-]{8,}"
    r"|[a-z0-9_.+%-]+@[a-z0-9.-]+\.[a-z]{2,}"
    r"|-----BEGIN [A-Z ]+KEY-----",
    re.IGNORECASE,
)


def safe_note(value, limit, label):
    value = text(value, limit)
    require(not any(c in value for c in "\t\x85\u2028\u2029"), f"{label}只接受一行文字")
    require(not PRIVATE.search(value), f"{label}含链接、路径、邮件地址或疑似凭据，请先脱敏")
    return value


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def validate_history(history):
    require(isinstance(history, list) and len(history) <= HISTORY_LIMIT, "流程日志最多保留 100 条")
    prior = None
    for event in history:
        fields(event, "at kind source summary evidence from to")
        at = event.get("at")
        require(isinstance(at, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z", at),
                "流程日志时间须为 UTC")
        current = datetime.fromisoformat(at[:-1])
        require(prior is None or prior <= current, "流程日志时间顺序无效")
        prior = current
        require(event.get("kind") in KINDS and event.get("source") in ("tracker", "manual"), "流程日志类型或来源无效")
        safe_note(event.get("summary"), 240, "流程日志摘要")
        if "evidence" in event:
            safe_note(event["evidence"], 160, "流程日志依据")
        if "from" in event or "to" in event:
            require(event["kind"] in ("stage", "rework") and event.get("from") in STAGES and event.get("to") in STAGES
                    and event["from"] != event["to"], "流程日志前后阶段须同时填写且不同")


def log_event(task, kind, summary, *, source="tracker", evidence=None, transition=None):
    event = {"at": now(), "kind": kind, "source": source, "summary": summary}
    if evidence:
        event["evidence"] = evidence
    if transition:
        event["from"], event["to"] = transition
    validate_history([event])
    old = task.get("history", [])
    content = {k: v for k, v in event.items() if k != "at"}
    if old and content == {k: v for k, v in old[-1].items() if k != "at"}:
        return False
    if old:
        require(datetime.fromisoformat(old[-1]["at"][:-1]) <= datetime.fromisoformat(event["at"][:-1]),
                "流程日志上一条时间晚于本机时间，请核对时钟后重试")
    task["history"] = [*old, event][-HISTORY_LIMIT:]
    return len(old) >= HISTORY_LIMIT
