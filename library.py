"""Filesystem store shared by the calendar, CLI and external clients."""

import datetime as dt
import fcntl
import hashlib
import io
import json
import os
import re
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

import projects

ROOT = Path(__file__).resolve().parent
BASE = Path(os.environ.get("SHIJIA_HOME", ROOT / "资料库")).expanduser().resolve()
CLI = os.environ.get("SHIJIA_BUNDLED_CLI", str(ROOT / "shijia.py"))
SOURCES, OUTPUTS = "原始资料", "工作文档"
STATES = ("todo", "doing", "pending", "back", "done")
META, TASKS = "event.json", "任务.json"
GROUPS = (SOURCES, OUTPUTS)
FIELDS = (
    "title",
    "date",
    "start",
    "end",
    "project",
    "kind",
    "notes",
    "archived",
    "calendar",
)


class Conflict(ValueError):
    pass


def encode(obj):
    return (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode()


def now():
    return dt.datetime.now().astimezone().isoformat(timespec="seconds")


def atomic(path, content):
    with tempfile.NamedTemporaryFile(
        dir=path.parent, prefix=".writing-", delete=False
    ) as f:
        f.write(content)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


@contextmanager
def lock():
    BASE.mkdir(parents=True, exist_ok=True)
    with os.fdopen(
        os.open(
            BASE / ".lock",
            os.O_CREAT | os.O_APPEND | os.O_WRONLY | os.O_NOFOLLOW,
            0o600,
        ),
        "ab",
    ) as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        projects.initialize(BASE)
        yield


def safe_name(name):
    if not name or name.startswith(".") or Path(name).name != name or "\0" in name:
        raise ValueError("文件名无效")
    return name


def group_path(folder, group):
    if group not in GROUPS:
        raise ValueError("资料分类无效")
    path = folder / group
    if path.is_symlink() or not path.is_dir():
        raise ValueError("资料目录异常：" + group)
    return path


def nested(folder, group, name, create=False):
    base = group_path(folder, group)
    parts = [safe_name(part) for part in name.split("/")]
    for item in parts[:-1]:
        base = base / item
        if base.is_symlink():
            raise ValueError("不能通过符号链接访问")
        if create:
            base.mkdir(exist_ok=True)
    return base / parts[-1]


def file_path(folder, group, name):
    path = nested(folder, group, name)
    if path.is_symlink() or not path.is_file():
        raise ValueError("文件不存在或为链接")
    return path


def check_importance(value):
    if type(value) is not int or not 1 <= value <= 5:
        raise ValueError("重要性应为 1 到 5 的整数")
    return value


def _save_file_rating(folder, event, key, level):
    """Called under the project lock. Keys are relative to the meeting."""
    ratings = event.setdefault("fileImportance", {})
    if level:
        ratings[key] = level
    else:
        ratings.pop(key, None)
    event["revision"] += 1
    event["updated"] = now()
    atomic(folder / META, encode(event))


def rate_file(folder, group, name, importance, *, previous=None, mtime=None):
    """Zero removes a mark. Only update metadata, never rewrite the source."""
    if type(importance) is not int or importance != 0:
        check_importance(importance)
    with lock():
        target = file_path(folder, group, name)
        event = metadata(folder)
        key = group + "/" + name
        old = event.get("fileImportance", {}).get(key, 0)
        if (previous is not None and previous != old) or (
            mtime is not None and str(target.stat().st_mtime_ns) != mtime
        ):
            raise Conflict("文件或重要性已变化，请刷新后重试")
        if old != importance:
            _save_file_rating(folder, event, key, importance)
            projects.note(
                folder.parent,
                "修改文件重要性",
                f"{key} · {old or '未标记'} → {importance or '未标记'}",
                event["id"],
                os.environ.get("SHIJIA_ACTOR", "我"),
            )
        return {"group": group, "name": name, "importance": importance}


def put(folder, group, name, stream, length, importance=None):
    """Stream a copy to the same volume; never replace an existing file."""
    target = nested(folder, group, name, create=True)
    base = target.parent
    if length < 0:
        raise ValueError("文件长度有误")
    if importance is not None:
        check_importance(importance)
    with tempfile.NamedTemporaryFile(dir=base, prefix=".import-") as f:
        while length:
            block = stream.read(min(length, 1024 * 1024))
            if not block:
                raise ValueError("传输中断")
            f.write(block)
            length -= len(block)
        f.flush()
        os.fsync(f.fileno())
        # A file re-imported at a previously deleted path starts unmarked.
        with lock():
            event = metadata(folder)
            key = group + "/" + name
            os.link(f.name, target)
            if importance or key in event.get("fileImportance", {}):
                try:
                    _save_file_rating(folder, event, key, importance)
                except OSError:
                    if target.samefile(f.name):
                        target.unlink()
                    raise
    projects.note(
        folder.parent,
        "导入资料" if group == SOURCES else "写入工作文档",
        key + (f" · 重要性 {importance}" if importance else ""),
        event["id"],
        os.environ.get("SHIJIA_ACTOR", "我"),
    )
    return str(target)


def reference(folder, path, importance=None):
    target = Path(path).expanduser()
    if not target.is_absolute() or not target.name or "\n" in path:
        raise ValueError("请填写本地文件或目录的绝对路径")
    if not (target.is_file() or target.is_dir()):
        raise ValueError("未找到指定的文件或文件夹")
    content = (
        "# 原地引用\n\n"
        + str(target)
        + "\n\n保留在原位置，未复制内容。移动后请重新关联。\n"
    ).encode()
    return put(
        folder,
        SOURCES,
        target.name + ".引用.md",
        io.BytesIO(content),
        len(content),
        importance,
    )


def files(folder, tracked=None, event=None):
    ratings = (event or metadata(folder)).get("fileImportance", {})
    for group in GROUPS:
        root = group_path(folder, group)
        for base, dirs, names in os.walk(root, followlinks=False):
            if tracked is not None and Path(base) != root:
                tracked.append(Path(base))
            dirs[:] = sorted(d for d in dirs if not d.startswith("."))
            for name in sorted(names):
                p = Path(base) / name
                if name.startswith(".") or p.is_symlink() or not p.is_file():
                    continue
                stat = p.stat()
                relative = str(p.relative_to(root))
                yield {
                    "group": group,
                    "name": relative,
                    "importance": ratings.get(group + "/" + relative, 0),
                    "size": stat.st_size,
                    "mtime": str(stat.st_mtime_ns),
                }


def search_content(folder, docs, term):
    for f in docs:
        if Path(f["name"]).suffix.lower() not in (
            ".md",
            ".txt",
            ".srt",
            ".vtt",
            ".csv",
            ".json",
            ".log",
        ):
            continue
        with file_path(folder, f["group"], f["name"]).open("rb") as stream:
            if term in stream.read(2097152).decode("utf-8", "replace").casefold():
                return f["name"]
    return None


def folders():
    if BASE.is_dir():
        for path in BASE.iterdir():
            if (
                not path.name.startswith(".")
                and not path.is_symlink()
                and path.is_dir()
            ) and ((path / META).exists() or re.search(r"_[a-f0-9]{12}$", path.name)):
                yield path


def find(eid):
    if not re.fullmatch("[a-f0-9]{12}", eid):
        raise ValueError("请使用会议 ID")
    matches = [p for p in folders() if p.name.endswith("_" + eid)]
    if len(matches) != 1:
        raise ValueError("未找到唯一会议：" + eid)
    return matches[0]


def validate(event):
    ratings = event.get("fileImportance", {})
    if not isinstance(ratings, dict):
        raise TypeError("文件重要性格式有误")
    for level in ratings.values():
        check_importance(level)
    if not all(isinstance(event[k], str) for k in FIELDS if k != "archived"):
        raise ValueError("事件字段必须是文字")
    if type(event["archived"]) is not bool:
        raise ValueError("归档标记无效")
    if not event["title"].strip() or len(event["title"]) > 160:
        raise ValueError("请填写 1 至 160 字的标题")
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", event["date"]):
        raise ValueError("日期格式为 YYYY-MM-DD")
    dt.date.fromisoformat(event["date"])
    if not all(
        re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", event[k]) for k in ("start", "end")
    ):
        raise ValueError("时间格式为 HH:MM")
    if event["end"] <= event["start"]:
        raise ValueError("结束时间须晚于开始时间，请使用同一天内的时间段")


def metadata(folder):
    if (folder / META).is_symlink():
        raise ValueError("元数据不可为链接")
    e = json.loads((folder / META).read_bytes())
    e.setdefault("calendar", "main")
    validate(e)
    if not re.fullmatch("[a-f0-9]{12}", e["id"]) or not folder.name.endswith(
        "_" + e["id"]
    ):
        raise ValueError("目录与事件 ID 不一致")
    return e


def save_event(data, eid=None):
    with lock():
        if eid:
            folder = find(eid)
            event = metadata(folder)
            if (
                data.get("revision") is not None
                and event["revision"] != data["revision"]
            ):
                raise Conflict("事件已更改，请刷新后重试")
        else:
            eid = uuid.uuid4().hex[:12]
            event = {
                "id": eid,
                "project": "",
                "calendar": "main",
                "kind": "会议",
                "notes": "",
                "archived": False,
                "revision": 0,
                "created": now(),
            }
        event.update({k: data[k] for k in FIELDS if k in data})
        event["title"] = event["title"].strip()
        event["revision"] += 1
        event["updated"] = now()
        validate(event)
        if event["calendar"] not in {
            item["id"] for item in projects.read()["calendars"]
        }:
            raise ValueError("请选择存在的日历")
        if event["revision"] == 1:
            label = re.sub(r"[/\\:\x00-\x1f]", "-", event["title"])[:40]
            folder = BASE / (
                "{}_{}_{}_{}".format(
                    event["date"], event["start"].replace(":", ""), label, eid
                )
            )
            with tempfile.TemporaryDirectory(dir=BASE, prefix=".new-") as temp:
                staging = Path(temp) / "event"
                staging.mkdir()
                for group in GROUPS:
                    (staging / group).mkdir()
                atomic(staging / TASKS, encode({"tasks": [], "logs": []}))
                atomic(staging / META, encode(event))
                guide = (ROOT / "meeting-guide.md").read_text().replace("{id}", eid)
                atomic(staging / "AGENTS.md", guide.encode())
                staging.rename(folder)
        else:
            atomic(folder / META, encode(event))
        action = (
            "新建事件"
            if event["revision"] == 1
            else ("归档事件" if event["archived"] else "恢复事件")
            if "archived" in data
            else "编辑事件"
        )
        projects.note(
            BASE,
            action,
            event["date"] + " " + event["start"] + " " + event["title"],
            eid,
            os.environ.get("SHIJIA_ACTOR", "我"),
        )
        return dict(event, path=str(folder))


def check(tasks, logs):
    ids = set()
    if not isinstance(tasks, list) or not isinstance(logs, list):
        raise TypeError("无效的任务文件")
    for t in tasks:
        if type(t.get("id")) is not int or t["id"] in ids or t["id"] < 1:
            raise ValueError("任务编号无效")
        ids.add(t["id"])
        if "importance" in t:
            check_importance(t["importance"])
        if any(
            not isinstance(v, str)
            for k, v in t.items()
            if k not in ("id", "importance")
        ):
            raise ValueError("任务字段须为文字")
        if not t["title"].strip() or not t["owner"].strip() or t["state"] not in STATES:
            raise ValueError("任务字段有误")
        if t["state"] in ("pending", "done") and not (
            t.get("result", "").strip() and t.get("criteria", "").strip()
        ):
            raise ValueError("缺少执行结果或验收标准")
        if t["state"] == "back" and not t.get("opinion", "").strip():
            raise ValueError("请填写退回意见")
    if any(
        not isinstance(row, list)
        or len(row) != 5
        or not all(isinstance(x, str) for x in row)
        for row in logs
    ):
        raise ValueError("无效的操作记录")


def read_tasks(folder):
    if (folder / TASKS).is_symlink():
        raise ValueError("任务清单不可为链接")
    raw = (folder / TASKS).read_bytes()
    d = json.loads(raw)
    for t in d["tasks"]:
        if t.get("importance") in ("1", "2", "3", "4", "5"):
            t["importance"] = int(t["importance"])
    check(d["tasks"], d["logs"])
    d["version"] = hashlib.sha256(raw).hexdigest()
    return d


def snapshot(folder):
    event = metadata(folder)
    return dict(
        read_tasks(folder),
        event=event,
        workspace=projects.read(),
        files=list(files(folder, event=event)),
        path=str(folder),
        cli=CLI,
    )


def commit(folder, body):
    check(body["tasks"], body["logs"])
    d = read_tasks(folder)
    if body["version"] != d["version"]:
        raise Conflict("数据已变化，请刷新后合并")
    if body["logs"][len(body["logs"]) - len(d["logs"]) :] != d["logs"]:
        raise ValueError("不能覆盖既有记录")
    if not {t["id"] for t in d["tasks"]}.issubset({t["id"] for t in body["tasks"]}):
        raise ValueError("不能覆盖既有任务")
    # Keep the on-disk string fields readable by older versions of 时夹.
    tasks = [
        dict(t, importance=str(t["importance"])) if "importance" in t else t
        for t in body["tasks"]
    ]
    atomic(folder / TASKS, encode({"tasks": tasks, "logs": body["logs"]}))


def change(eid, data, tid=None):
    with lock():
        folder = find(eid)
        d = read_tasks(folder)
        if data.get("version") and data["version"] != d["version"]:
            raise Conflict("版本已更新，请重新读取")
        by = data.get("by") or "Agent"
        level = data.get("importance")
        mark_only = (
            level is not None
            and tid is not None
            and all(
                data.get(k) is None
                for k in (
                    "title",
                    "source",
                    "criteria",
                    "owner",
                    "progress",
                    "proof",
                    "result",
                    "state",
                    "opinion",
                )
            )
        )
        if tid is None:
            t = {
                "id": max([t["id"] for t in d["tasks"]] + [0]) + 1,
                "origin": by,
                "state": "todo",
                "owner": data.get("owner") or by,
            }
            d["tasks"].append(t)
            action = "创建任务"
        else:
            t = next((x for x in d["tasks"] if x["id"] == tid), None)
            if not t:
                raise ValueError("任务不存在")
            action = "更新任务"
            if not mark_only and t["state"] == "done" and data.get("state") != "doing":
                raise ValueError("已通过的任务需先用 doing 重新打开")
            if not mark_only and t["state"] == "pending" and not data.get("state"):
                t["state"] = "doing"
        if level is not None:
            if type(level) is int and level == 0:
                t.pop("importance", None)
            else:
                t["importance"] = check_importance(level)
            if mark_only:
                action = "修改任务重要性"
        if data.get("state") == "back" and not (data.get("opinion") or "").strip():
            raise ValueError("请写明退回意见")
        if data.get("state") == "done":
            if t["state"] != "pending":
                raise ValueError("请先提交验收")
            t["opinion"] = data.get("opinion") or ""
        for key in (
            "title",
            "source",
            "criteria",
            "owner",
            "progress",
            "result",
            "proof",
            "state",
            "opinion",
        ):
            if data.get(key) is not None:
                t[key] = data[key]
        if t["state"] == "pending" and not mark_only:
            t["submitter"] = by
        note = " · ".join(
            t[k]
            for k in (
                "state",
                "source",
                "criteria",
                "progress",
                "result",
                "proof",
                "opinion",
            )
            if t.get(k)
        )
        if level is not None:
            note += f" · 重要性 {level or '未标记'}"
        d["logs"].insert(0, [now(), by, t["title"], action, note])
        commit(folder, d)
        return t


def fingerprint(paths):
    return tuple(
        (s.st_ino, s.st_mtime_ns, s.st_ctime_ns, s.st_size)
        for s in (p.lstat() for p in paths)
    )


class CalendarIndex:
    """Process-local summaries only. Search and CLI read source files directly."""

    def __init__(self):
        self.rows = {}
        self.guard = threading.Lock()

    def read(self):
        with self.guard:
            result = catalogue(False, cache=self.rows)
            if len(self.rows) > len(result["events"]) + 32:
                active = {Path(e["path"]) for e in result["events"]}
                self.rows = {k: v for k, v in self.rows.items() if k in active}
            return result


def catalogue(
    archived=None,
    start=None,
    end=None,
    query="",
    include_tasks=False,
    cache=None,
    importance=None,
):
    if importance is not None:
        check_importance(importance)
    started = time.time_ns()
    items, errors = [], []
    for folder in folders():
        try:
            if cache is not None:
                saved = cache.get(folder)
                if saved:
                    paths, signature, event = saved
                    try:
                        if signature == fingerprint(paths):
                            items.append(event)
                            continue
                    except FileNotFoundError:
                        pass
                    del cache[folder]
                paths = [
                    folder / META,
                    folder / TASKS,
                    folder / SOURCES,
                    folder / OUTPUTS,
                ]
                before = fingerprint(paths)
            e = metadata(folder)
            if archived is not None and archived != e["archived"]:
                continue
            if (start and e["date"] < start) or (end and e["date"] > end):
                continue
            d = read_tasks(folder)
            tasks = d["tasks"]
            nested_dirs = []
            docs = list(files(folder, nested_dirs if cache is not None else None, e))
            e.pop("fileImportance", None)
            matching_files, matching_tasks = docs, tasks
            if importance is not None:
                matching_files = [f for f in docs if f["importance"] == importance]
                matching_tasks = [t for t in tasks if t.get("importance") == importance]
                if not matching_files and not matching_tasks:
                    continue
            if (
                query
                and query.casefold()
                not in " ".join(
                    [str(v) for v in e.values()]
                    + [str(v) for t in matching_tasks for v in t.values()]
                    + [f["name"] for f in matching_files]
                ).casefold()
            ):
                match = search_content(folder, matching_files, query.casefold())
                if not match:
                    continue
                e["match"] = match
            if importance is not None:
                e["matches"] = {"files": matching_files, "tasks": matching_tasks}
            counts = {
                state: sum(t["state"] == state for t in tasks) for state in STATES
            }
            status = next(
                (s for s in ("back", "pending", "doing", "todo", "done") if counts[s]),
                "empty",
            )
            e.update(
                path=str(folder),
                counts=counts,
                total=len(tasks),
                status=status,
                fileCount=len(docs),
                version=d["version"],
            )
            if include_tasks:
                e["tasks"] = tasks
            items.append(e)
            if (
                cache is not None
                and before == fingerprint(paths)
                and (
                    not nested_dirs
                    or max(p.stat().st_mtime_ns for p in nested_dirs) < started
                )
            ):
                paths.extend(nested_dirs)
                cache[folder] = (paths, before + fingerprint(paths[4:]), e)
        except (ValueError, TypeError, KeyError, OSError, AttributeError) as err:
            errors.append(folder.name + " · " + str(err))
    return {
        "events": sorted(items, key=lambda e: (e["date"], e["start"], e["end"])),
        "errors": errors,
        "workspace": projects.read() if (BASE / projects.MARKER).exists() else None,
        "library": str(BASE),
        "cli": CLI,
    }
