"""看板命令共用的验证和原子写入。"""

import json
import os
import re
import tempfile
from contextlib import contextmanager
from pathlib import Path

from watch import LIMIT, snapshot


def require(value, reason):
    if not value:
        raise ValueError(reason)


def fields(obj, keys):
    require(isinstance(obj, dict) and not set(obj) - set(keys.split()),
            "unexpected fields; use the documented minimal projection")


def text(value, limit):
    require(isinstance(value, str) and value.strip() == value and value
            and len(value.encode("utf-16-le")) <= limit * 2
            and not re.search(r"[\x00-\x08\x0a-\x1f\x7f\u202a-\u202e\u2066-\u2069]", value),
            "invalid text or length")
    return value


@contextmanager
def exclusive_writer(board):
    # One short-lived lock directory per board; mkdir is exclusive on Windows and POSIX.
    lock = board.with_name("." + board.name + ".task-flow.lock")
    try:
        lock.mkdir(mode=0o700)
    except FileExistsError as error:
        raise ValueError("board locked by another writer; wait and retry") from error
    try:
        yield
    finally:
        lock.rmdir()


def board_bytes(data):
    payload = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
    require(len(payload) <= LIMIT, "看板不能超过 2 MiB")
    return payload


def write_board(path, before, data):
    payload = board_bytes(data)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
            temp = Path(f.name)
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        if before is None:
            os.link(temp, path)  # never overwrite a concurrent first writer
        else:
            require(snapshot(path) == before, "看板被另一处修改，请重新读取后重试")
            os.replace(temp, path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)
