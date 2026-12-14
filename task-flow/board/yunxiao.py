"""Merge a minimal, previously authorized Yunxiao read into a local v1 board.

No network access and no credentials. The input contract is in README.md.
"""

import argparse
import json
import re
import stat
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
        fields(source, "organizationId projectId workItemId url status readAt serialNumber")
        ref = key(source)
        require(ref not in linked, "duplicate Yunxiao identity")
        linked[ref] = i

    for item in feed["items"]:
        fields(item, "id subject serialNumber space status url deliveryId")
        fields(item.get("space"), "id")
        fields(item.get("status"), "name")
        require(identity(item["space"].get("id")) == project, "work item belongs to a different project")
        url = text(item.get("url"), 600)
        require(re.fullmatch(r"https://devops\.aliyun\.com/[A-Za-z0-9_./~-]+", url)
                and not any(v in ("", ".", "..") for v in url.split("/")[3:]),
                "expected a direct devops.aliyun.com work item URL (no credentials/query)")
        source = {
            "organizationId": org, "projectId": project, "workItemId": identity(item.get("id")),
            "serialNumber": text(item.get("serialNumber"), 64), "url": url,
            "status": text(item["status"].get("name"), 80), "readAt": feed["readAt"],
        }
        ref = key(source)
        require(ref not in seen, "duplicate work item in read")
        seen.add(ref)
        title = text(item.get("subject"), 160)
        if ref in linked:
            index = linked[ref]
            old = tasks[index]
            require("deliveryId" not in item or item["deliveryId"] == old["id"],
                    "delivery ID mismatch for existing link")
            previous = old["yunxiao"]
            if "readAt" in previous:
                prior = timestamp(previous["readAt"])
                require(prior < read_at or (prior == read_at and previous == source and old["title"] == title),
                        "stale or conflicting read; fetch the same item again")
            # The project may use arbitrary workflow names. Preserve local delivery
            # phase, notes, repository links and verification even after a new read.
            tasks[index] = {**old, "title": title, "yunxiao": source}
            if title != old["title"] or previous.get("status") != source["status"]:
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
