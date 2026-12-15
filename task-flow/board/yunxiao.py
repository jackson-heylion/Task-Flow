"""Merge a minimal, previously authorized Yunxiao read into a local v1 board.

No network access and no credentials. The input contract is in README.md.
"""

import argparse
import json
import math
import re
import stat
from dataclasses import dataclass, fields as model_fields
from typing import Optional
from datetime import datetime
from pathlib import Path

from history import validate_history
from store import board_bytes, exclusive_writer, fields, require, text, write_board
from watch import LIMIT, snapshot


def identity(value):
    require(re.fullmatch(r"[A-Za-z0-9_-]+", text(value, 100)), "invalid Yunxiao ID")
    return value


def timestamp(value):
    require(re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z", text(value, 24)),
            "expected a UTC ISO timestamp")
    return datetime.fromisoformat(value[:-1])


def key(source):
    return tuple(identity(source.get(k)) for k in ("organizationId", "projectId", "workItemId"))


@dataclass(frozen=True)
class WorkFields:
    """已脱敏的云效字段。缺项表示本次未取得该值。"""
    type: str  # 工作项类型
    assignee: Optional[str] = None  # 云效负责人代号，与本地跟进人独立
    parentId: Optional[str] = None  # 父项内部 ID
    sprint: Optional[str] = None  # 迭代名；只在字段显式为 null 时表示确认未排
    sprintId: Optional[str] = None  # 迭代内部 ID
    priority: Optional[str] = None  # 优先级
    system: Optional[str] = None  # 需求归属系统
    source: Optional[str] = None  # 需求来源
    leaderHours: Optional[float] = None  # 组长预计小时
    personalHours: Optional[float] = None  # 个人预计小时
    thirdPartyHours: Optional[float] = None  # 第三方预计小时
    estimatedHours: Optional[float] = None  # 标准预计小时
    effortHours: Optional[float] = None  # 已回读的标准预计明细合计小时
    actualHours: Optional[float] = None  # 实际投入小时
    smokeRejected: Optional[str] = None  # 冒烟驳回
    actualStart: Optional[str] = None  # 实际开始时间
    actualTest: Optional[str] = None  # 实际提测时间
    severity: Optional[str] = None  # 缺陷严重程度


def work_fields(raw):
    fields(raw, " ".join(f.name for f in model_fields(WorkFields)))
    text(raw.get("type"), 100)
    require("sprint" not in raw or raw["sprint"] is not None or "sprintId" not in raw,
            "确认未排迭代不能同时提供迭代 ID")
    for name, value in raw.items():
        if name.endswith("Hours"):
            require(type(value) in (int, float) and 0 <= value <= 9007199254740991 and math.isfinite(value),
                    "工时须为非负数")
        elif name == "sprint" and value is None:
            continue
        elif name in ("parentId", "sprintId"):
            require(identity(value) != "EMPTY_VALUE", "空 ID 请省略")
        else:
            text(value, 100)
    return WorkFields(**raw)


def sprint_projection(raw):
    """Only the native top-level sprint object can be normalized here."""
    if raw is None:
        return {"sprint": None}
    fields(raw, "id name")
    result = {}
    for source, target in (("id", "sprintId"), ("name", "sprint")):
        value = raw.get(source)
        if value is not None:
            require(isinstance(value, str), "invalid native sprint value")
            if value.strip() and value.strip() != "EMPTY_VALUE":
                result[target] = value.strip()
    return result


def ticket_matches(url, source):
    link = re.fullmatch(r"https://devops\.aliyun\.com/projex/(?:project/([\w-]+)/)?(?:req|task|bug)/([\w-]+)",
                        text(url, 600), re.ASCII)
    return bool(link and link[1] in (None, source["projectId"])
                and link[2] in (source["workItemId"], source.get("serialNumber")))


def validate_source(source):
    fields(source, "organizationId projectId workItemId url status readAt serialNumber details alerts")
    ref = key(source)
    if "details" in source:
        work_fields(source["details"])
    if "alerts" in source:
        require("details" in source and isinstance(source["alerts"], list) and len(source["alerts"]) <= 30,
                "核对提示无效")
        for alert in source["alerts"]:
            text(alert, 160)
    return ref


def merge(board, feed):
    """No implicit deletes, no title-based matching, no guessing workflow transitions."""
    fields(board, "version tasks sample")
    require(board.get("version") == 1 and not board.get("sample") and isinstance(board.get("tasks"), list),
            "expected a non-demo v1 board")
    fields(feed, "organizationId projectId readAt items")
    org, project = identity(feed.get("organizationId")), identity(feed.get("projectId"))
    read_at = timestamp(feed.get("readAt"))
    require(isinstance(feed.get("items"), list) and feed["items"], "no work items; nothing to merge")
    tasks = list(board["tasks"])
    names, linked, seen = set(), {}, set()
    for i, t in enumerate(tasks):
        require(isinstance(t, dict), "invalid task")
        if "history" in t:
            validate_history(t["history"])
        name = text(t.get("id"), 64).lower()
        require(name not in names, "duplicate delivery ID")
        names.add(name)
        if t.get("mode", "local") == "local":
            require("yunxiao" not in t, "local task cannot carry a Yunxiao identity")
            continue
        require(t["mode"] == "yunxiao" and isinstance(t.get("yunxiao"), dict), "unknown mode")
        source = t["yunxiao"]
        ref = validate_source(source)
        require(ref not in linked, "duplicate Yunxiao identity")
        linked[ref] = i

    for item in feed["items"]:
        fields(item, "id subject serialNumber space status url deliveryId details alerts sprint")
        fields(item.get("space"), "id")
        fields(item.get("status"), "name")
        require(identity(item["space"].get("id")) == project, "work item belongs to a different project")
        source = {
            "organizationId": org, "projectId": project, "workItemId": identity(item.get("id")),
            "serialNumber": text(item.get("serialNumber"), 64),
            "status": text(item["status"].get("name"), 80), "readAt": feed["readAt"],
        }
        for name in ("details", "alerts", "url"):
            if name in item:
                source[name] = item[name]
        if "sprint" in item:
            details = item.get("details")
            require(isinstance(details, dict) and not {"sprint", "sprintId"} & details.keys(),
                    "原生迭代投影需要 details.type，且不能与已有迭代字段并填")
            source["details"] = {**details, **sprint_projection(item["sprint"])}
        ref = validate_source(source)
        if "url" in source:
            require(ticket_matches(source["url"], source), "请核对云效直链的项目和工单，无法核实时省略 url")
        require(ref not in seen, "duplicate work item in read")
        seen.add(ref)
        title = text(item.get("subject"), 160)
        if ref in linked:
            index = linked[ref]
            old = tasks[index]
            require("deliveryId" not in item or item["deliveryId"] == old["id"],
                    "delivery ID mismatch for existing link")
            previous = old["yunxiao"]
            if "url" not in source and previous.get("url") and ticket_matches(previous["url"], source):
                source["url"] = previous["url"]
            require("details" not in previous or "details" in source,
                    "已有字段核对记录，请用完整快照刷新，避免丢失核对结果")
            if "readAt" in previous:
                prior = timestamp(previous["readAt"])
                require(prior < read_at or (prior == read_at and previous == source and old["title"] == title),
                        "stale or conflicting read; fetch the same item again")
            # The project may use arbitrary workflow names. Preserve local delivery
            # phase, notes, repository links and verification even after a new read.
            tasks[index] = {**old, "title": title, "yunxiao": source}
            if title != old["title"] or any(previous.get(k) != source.get(k)
                                            for k in ("status", "details", "alerts", "url")):
                tasks[index]["updatedAt"] = feed["readAt"]
        else:
            name = text(item.get("deliveryId", source["serialNumber"]), 64)
            require(name.lower() not in names, "delivery ID already in use; choose a distinct deliveryId")
            names.add(name.lower())
            tasks.append({"id": name, "title": title, "mode": "yunxiao", "yunxiao": source,
                          "stage": "todo", "updatedAt": feed["readAt"]})
    require(len(tasks) <= 1000, "more than 1000 tasks")
    return {"version": 1, "tasks": tasks}


def run(board, feed, write=False):
    require(board.suffix.lower() == ".json" and feed.suffix.lower() == ".json"
            and board.resolve() != feed.resolve(), "supply two distinct .json files")
    if write:
        with exclusive_writer(board):
            return apply_read(board, feed, True)
    return apply_read(board, feed, False)


def apply_read(board, feed, write):
    require(stat.S_ISREG(feed.lstat().st_mode) and feed.stat().st_size <= LIMIT, "invalid input file")
    before = snapshot(board) if board.exists() else None
    original = json.loads(before) if before is not None else {"version": 1, "tasks": []}
    incoming = json.loads(feed.read_text(encoding="utf-8-sig"))
    updated = merge(original, incoming)
    if write:
        write_board(board, before, updated)
    else:
        board_bytes(updated)
    return len(incoming["items"]), len(updated["tasks"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("board", type=Path, help="target board.json (can be new)")
    parser.add_argument("feed", type=Path, help="minimal read.json, not raw MCP output")
    parser.add_argument("--write", action="store_true", help="apply to the local JSON; default is dry-run")
    args = parser.parse_args()
    try:
        count, total = run(args.board, args.feed, args.write)
    except (ValueError, OSError, RecursionError) as error:
        parser.error(str(error))
    print(f"{'Applied locally' if args.write else 'Dry run'}: {count} item(s), {total} board tasks.")
