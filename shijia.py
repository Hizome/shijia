#!/usr/bin/env python3
"""时夹 · local calendar and Agent interface."""

import argparse
import datetime as dt
import io
import os
import sys
import uuid
import webbrowser
import zipfile
from pathlib import Path

import library as lib
import projects


def filters(p):
    p.add_argument("--from", dest="since", type=dt.date.fromisoformat)
    p.add_argument("--to", dest="until", type=dt.date.fromisoformat)
    p.add_argument("--last-week", action="store_true")
    p.add_argument("--query", "-q", default="")
    archive = p.add_mutually_exclusive_group()
    archive.add_argument("--archived", action="store_true")
    archive.add_argument("--include-archived", action="store_true")
    p.add_argument("--importance", type=int, choices=range(1, 6))


def parse():
    parser = argparse.ArgumentParser(description="时夹 · 管理本地会议、文件与任务")
    top = parser.add_subparsers(dest="group", required=True)
    sub = top.add_parser("projects").add_subparsers(dest="action", required=True)
    for act in [
        "create",
        "check",
        "save",
        "copy",
        "export",
        "import",
        "history",
        "calendar",
    ]:
        pr = sub.add_parser(act)
        if act == "import":
            pr.add_argument("source")
        if act in ("create", "copy", "export", "import"):
            pr.add_argument("path")
        if act == "check":
            pr.add_argument("path", nargs="?")
        if act == "calendar":
            pr.add_argument("name")
            pr.add_argument("--id")
    serve = top.add_parser("serve")
    serve.add_argument("--open", action="store_true")
    serve.add_argument("--port", type=int, default=0)
    for group, actions in {
        "meetings": "list show create update",
        "files": "list add link note rate",
        "tasks": "list add update submit",
    }.items():
        sub = top.add_parser(group).add_subparsers(dest="action", required=True)
        for action in actions.split():
            p = sub.add_parser(action)
            if action == "list" and group != "files":
                filters(p)
                if group == "tasks":
                    p.add_argument("meeting", nargs="?")
                    p.add_argument("--unfinished", action="store_true")
                    p.add_argument("--state", choices=lib.STATES)
                continue
            if action != "create":
                p.add_argument("meeting", help="会议 ID")
            if group in ("files", "tasks"):
                p.add_argument(
                    "--importance",
                    type=int,
                    choices=range(0 if action in ("rate", "update") else 1, 6),
                    required=action == "rate",
                )
            if group == "meetings" and action in ("create", "update"):
                for k in lib.FIELDS:
                    if k != "archived":
                        p.add_argument(
                            "--" + k,
                            required=action == "create"
                            and k in ("title", "date", "start", "end"),
                        )
                p.add_argument(
                    "--archived", action=argparse.BooleanOptionalAction, default=None
                )
                p.add_argument("--revision", type=int)
            elif group == "files" and action == "rate":
                p.add_argument("folder", choices=lib.GROUPS)
                p.add_argument("name", help="组内相对路径")
                p.add_argument("--previous", type=int, choices=range(6))
                p.add_argument("--mtime")
            elif group == "files" and action == "note":
                p.add_argument("text", help="随手记正文或链接")
            elif group == "files" and action in ("add", "link"):
                p.add_argument("path", type=Path)
                if action == "add":
                    p.add_argument("--output", action="store_true", help="放入工作文档")
            elif group == "tasks":
                if action != "add":
                    p.add_argument("task", type=int)
                    if action == "update":
                        p.add_argument("--state", choices=lib.STATES)
                    else:
                        p.set_defaults(state="pending")
                    for k in ("progress", "proof", "result", "opinion"):
                        p.add_argument("--" + k)
                p.add_argument("--title", required=action == "add")
                for k in ("source", "criteria", "owner", "version", "by"):
                    p.add_argument("--" + k)
    return parser.parse_args()


def run(a):
    if a.group == "projects":
        return projects.command(a)
    if a.group == "serve":
        with lib.lock():
            pass
        from http.server import ThreadingHTTPServer

        from server import Handler

        with ThreadingHTTPServer(("127.0.0.1", a.port), Handler) as server:
            url = f"http://127.0.0.1:{server.server_port}/"
            print("时夹", url, "按 Ctrl+C 停止", flush=True)
            if a.open:
                webbrowser.open(url)
            server.serve_forever()
        return
    os.environ["SHIJIA_ACTOR"] = "命令行"
    eid = getattr(a, "meeting", None)
    if a.action == "list" and a.group != "files":
        if a.last_week:
            today = dt.date.today()
            a.until = today - dt.timedelta(days=today.weekday() + 1)
            a.since = a.until - dt.timedelta(days=6)
        result = lib.catalogue(
            None if a.include_archived else a.archived,
            a.since and str(a.since),
            a.until and str(a.until),
            a.query,
            include_tasks=a.group == "tasks",
            importance=a.importance if a.group == "meetings" else None,
        )
        if a.group == "tasks":
            if eid:
                lib.find(eid)
            result["tasks"] = [
                dict(t, meeting=e["id"], meetingTitle=e["title"], date=e["date"])
                for e in result.pop("events")
                if not eid or eid == e["id"]
                for t in e["tasks"]
                if (not a.unfinished or t["state"] != "done")
                and (not a.state or t["state"] == a.state)
                and (not a.importance or t.get("importance") == a.importance)
            ]
        return result
    if a.group == "meetings":
        if a.action == "show":
            return lib.snapshot(lib.find(eid))
        return lib.save_event({k: v for k, v in vars(a).items() if v is not None}, eid)
    if a.group == "files":
        folder = lib.find(eid)
        if a.action == "list":
            return {
                "path": str(folder),
                "files": [
                    f
                    for f in lib.files(folder)
                    if not a.importance or f["importance"] == a.importance
                ],
            }
        if a.action == "rate":
            return lib.rate_file(
                folder,
                a.folder,
                a.name,
                a.importance,
                previous=a.previous,
                mtime=a.mtime,
            )
        if a.action == "note":
            if not a.text.strip():
                raise ValueError("随手记不能为空")
            stamp = dt.datetime.now().strftime("%Y-%m-%d_%H%M%S_%f")[:-3]
            name = f"随手记/{stamp}_{uuid.uuid4().hex[:8]}.txt"
            raw = a.text.encode()
            return {
                "path": lib.put(
                    folder, lib.SOURCES, name, io.BytesIO(raw), len(raw), a.importance
                )
            }
        if a.action == "link":
            return {
                "path": lib.reference(
                    folder, str(a.path.expanduser().absolute()), a.importance
                )
            }
        if a.path.is_dir():
            paths = []
            if a.path.resolve() in folder.parents or a.path.resolve() == folder:
                raise ValueError("不能将包含会议的目录复制到自身")
            for f in sorted(a.path.rglob("*")):
                if (
                    f.is_symlink()
                    or not f.is_file()
                    or any(k.startswith(".") for k in f.relative_to(a.path).parts)
                ):
                    continue
                with f.open("rb") as stream:
                    paths.append(
                        lib.put(
                            folder,
                            lib.OUTPUTS if a.output else lib.SOURCES,
                            str(f.relative_to(a.path.parent)),
                            stream,
                            f.stat().st_size,
                            a.importance,
                        )
                    )
            return {"paths": paths}
        with a.path.open("rb") as f:
            return {
                "path": lib.put(
                    folder,
                    lib.OUTPUTS if a.output else lib.SOURCES,
                    a.path.name,
                    f,
                    a.path.stat().st_size,
                    a.importance,
                )
            }
    return lib.change(eid, vars(a), getattr(a, "task", None))


if __name__ == "__main__":
    try:
        result = run(parse())
        if result is not None:
            sys.stdout.buffer.write(lib.encode(result))
    except KeyboardInterrupt:
        pass
    except (
        zipfile.BadZipFile,
        ValueError,
        TypeError,
        KeyError,
        OSError,
        AttributeError,
    ) as err:
        sys.exit(str(err))
