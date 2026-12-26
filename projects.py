"""Portable project folders, calendar metadata and checked project copies."""

import hashlib
import json
import os
import re
import shutil
import stat
import tempfile
import uuid
import zipfile
from pathlib import Path

import library as lib

MARKER = "shijia.json"
HISTORY = "操作记录.jsonl"
INVENTORY = "项目清单.json"
DEFAULT = [{"id": "main", "name": "默认日历"}]
FORMAT = "shijia.project"


def read(base=None):
    base = base or lib.BASE
    marker = base / MARKER
    if marker.is_symlink() or not marker.is_file():
        raise ValueError("这不是时夹项目。请选择含 shijia.json 的项目文件夹。")
    obj = json.loads(marker.read_bytes())
    if (
        not isinstance(obj, dict)
        or obj.get("format") != FORMAT
        or type(obj.get("version")) is not int
        or obj["version"] != 1
    ):
        raise ValueError("项目格式或版本不受支持")
    if not re.fullmatch("[a-f0-9]{32}", obj["id"]) or not obj["name"].strip():
        raise ValueError("项目编号或名称无效")
    ids = set()
    for c in obj["calendars"]:
        if (
            not re.fullmatch("main|[a-f0-9]{12}", c["id"])
            or c["id"] in ids
            or not c["name"].strip()
        ):
            raise ValueError("项目日历配置无效")
        ids.add(c["id"])
    if "main" not in ids:
        raise ValueError("项目缺少默认日历")
    return obj


def note(base, action, detail="", event="", by="我"):
    if not (base / MARKER).is_file():
        return
    row = dict(time=lib.now(), action=action, detail=detail, event=event, by=by)
    fd = os.open(
        base / HISTORY, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600
    )
    with os.fdopen(fd, "ab") as stream:
        stream.write((json.dumps(row, ensure_ascii=False) + "\n").encode())


def records(base):
    log = base / HISTORY
    if log.is_symlink():
        raise ValueError("记录不可为链接")
    if log.exists():
        with log.open(encoding="utf-8") as f:
            for line in f:
                row = json.loads(line)
                if not all(
                    isinstance(row[k], str)
                    for k in ("time", "action", "detail", "event", "by")
                ):
                    raise ValueError("操作记录损坏")
                yield row


def history():
    rows = list(records(lib.BASE))
    for p in lib.folders():
        e = lib.metadata(p)
        for time, by, title, action, note_text in lib.read_tasks(p)["logs"]:
            rows.append(
                dict(
                    time=time,
                    by=by,
                    action=action,
                    detail=f"{e['title']} · {title} · {note_text}",
                    event=e["id"],
                )
            )
    return sorted(
        reversed(rows),
        key=lambda r: r["time"].replace("T", " ").replace("/", "-"),
        reverse=True,
    )


def validate(base, legacy=False):
    if not base.is_dir():
        raise ValueError("请选择项目文件夹")
    cfg = {"calendars": DEFAULT} if legacy else read(base)
    ids = set()
    refs = 0
    for p in base.iterdir():
        if p.is_symlink():
            raise ValueError("项目根目录不能包含符号链接：" + p.name)
        if p.name.startswith("."):
            continue
        if not p.is_dir():
            continue
        if not (p / lib.META).is_file():
            raise ValueError("缺少事件配置：" + p.name)
        e = lib.metadata(p)
        if e["id"] in ids or e.get("calendar", "main") not in {
            c["id"] for c in cfg["calendars"]
        }:
            raise ValueError("会议编号重复或所属日历不存在：" + p.name)
        if type(e["revision"]) is not int or e["revision"] < 1:
            raise ValueError("事件修订号无效")
        ids.add(e["id"])
        lib.read_tasks(p)
        refs += sum(f["name"].endswith(".引用.md") for f in lib.files(p))
    list(records(base))
    return dict(cfg, path=str(base), meetings=len(ids), references=refs)


def initialize(base, name=None):
    base.mkdir(parents=True, exist_ok=True)
    if (base / MARKER).exists():
        return read(base)
    visible = [p for p in base.iterdir() if not p.name.startswith(".")]
    if visible:
        if not any((p / lib.META).is_file() for p in visible) or any(
            p.is_file() and p.name != "AGENTS.md" for p in visible
        ):
            raise ValueError("该文件夹不是旧版时夹资料库，不能自动转换")
        validate(base, legacy=True)
    info = dict(
        format=FORMAT,
        version=1,
        id=uuid.uuid4().hex,
        name=(name or base.name).strip(),
        created=lib.now(),
        calendars=DEFAULT,
    )
    if not info["name"]:
        raise ValueError("请填写项目名")
    if not (base / "AGENTS.md").exists():
        lib.atomic(base / "AGENTS.md", (lib.ROOT / "project-guide.md").read_bytes())
    lib.atomic(base / MARKER, lib.encode(info))
    note(base, "升级旧资料库" if visible else "新建项目", info["name"])
    return info


def calendar(name, key=None):
    name = name.strip()
    if not name or len(name) > 64:
        raise ValueError("日历名称须在 1 至 64 字之间")
    with lib.lock():
        cfg = read()
        if any(c["name"] == name and c["id"] != key for c in cfg["calendars"]):
            raise ValueError("已有同名日历")
        if key:
            item = next((c for c in cfg["calendars"] if c["id"] == key), None)
            if not item:
                raise ValueError("找不到日历")
            old = item["name"]
            item["name"] = name
        else:
            item = dict(id=uuid.uuid4().hex[:12], name=name)
            cfg["calendars"].append(item)
        lib.atomic(lib.BASE / MARKER, lib.encode(cfg))
        note(
            lib.BASE,
            "日历改名" if key else "新增日历",
            old + " → " + name if key else name,
        )
        return item


def tree(base):
    """Include nested attachments and empty folders, never traverse links."""

    def fail(err):
        raise err

    for directory, dirs, names in os.walk(base, onerror=fail):
        here = Path(directory)
        for name in sorted(dirs + names):
            p = here / name
            if p.is_symlink() or not (p.is_file() or p.is_dir()):
                raise ValueError("项目内存在链接或特殊文件：" + str(p))
            if name == ".DS_Store" or (here == base and name in (".lock", INVENTORY)):
                continue
            yield p, p.relative_to(base).as_posix()


def inventory(base):
    entries = {}
    for p, key in tree(base):
        if p.is_dir():
            entries[key + "/"] = None
        else:
            digest = hashlib.sha256()
            with p.open("rb") as f:
                for block in iter(lambda: f.read(1024 * 1024), b""):
                    digest.update(block)
            entries[key] = digest.hexdigest()
    return entries


def snapshot(base):
    cfg = validate(base)
    data = dict(id=cfg["id"], saved=lib.now(), files=inventory(base))
    lib.atomic(base / INVENTORY, lib.encode(data))
    return cfg


def export(target):
    if target == lib.BASE or lib.BASE in target.parents:
        raise ValueError("请保存到项目外部")
    if target.exists():
        raise FileExistsError("目标已存在，请改用新名称")
    with lib.lock(), tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        cfg = validate(lib.BASE)
        out = Path(tmp) / "project.zip"
        entries = inventory(lib.BASE)
        with zipfile.ZipFile(
            out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=2
        ) as z:
            for key, expected in entries.items():
                p = lib.BASE / key
                if expected is None:
                    z.write(p, key)
                    continue
                h = hashlib.sha256()
                with p.open("rb") as src, z.open(key, "w", force_zip64=True) as dst:
                    for part in iter(lambda: src.read(1024 * 1024), b""):
                        h.update(part)
                        dst.write(part)
                if h.hexdigest() != expected:
                    raise ValueError("项目在导出过程中发生变化，请重试")
            z.writestr(
                INVENTORY,
                lib.encode(dict(id=cfg["id"], saved=lib.now(), files=entries)),
            )
        os.link(out, target)
        note(lib.BASE, "导出项目包", target.name)
    return dict(cfg, archive=str(target))


def unpack(src, stage):
    with zipfile.ZipFile(src) as z:
        names = z.namelist()
        if (
            MARKER not in names
            or INVENTORY not in names
            or len(set(names)) != len(names)
        ):
            raise ValueError("请选择时夹导出的完整项目包")
        if sum(i.file_size for i in z.infolist()) > shutil.disk_usage(stage).free:
            raise ValueError("磁盘空间不足")
        for i in z.infolist():
            parts = i.filename.removesuffix("/").split("/")
            mode = stat.S_IFMT(i.external_attr >> 16)
            if any(k in ("", ".", "..") or "\\" in k for k in parts) or mode not in (
                0,
                stat.S_IFREG,
                stat.S_IFDIR,
            ):
                raise ValueError("项目包包含非法路径或链接")
            p = stage.joinpath(*parts)
            if i.is_dir():
                p.mkdir(parents=True, exist_ok=True)
            else:
                p.parent.mkdir(parents=True, exist_ok=True)
                with z.open(i) as inp, p.open("xb") as out:
                    shutil.copyfileobj(inp, out, 1024 * 1024)
    check = json.loads((stage / INVENTORY).read_bytes())
    if check["id"] != read(stage)["id"] or check["files"] != inventory(stage):
        raise ValueError("校验失败，项目包中的文件与清单不一致")


def publish(target, source=None, action="导入项目"):
    if target.exists() or target.is_symlink():
        raise FileExistsError("目标已存在，请指定新文件夹")
    if source and source in target.parents:
        raise ValueError("不能存入源项目内部")
    if any((p / MARKER).is_file() for p in target.parents):
        raise ValueError("请在其他项目之外新建文件夹")
    if not target.name.strip() or target.name.startswith("."):
        raise ValueError("请输入项目名称")
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        stage = Path(tmp) / "new"
        stage.mkdir()
        if source is None:
            initialize(stage, target.name)
        else:
            if source.is_dir():
                validate(source)
                entries = inventory(source)
                for key in entries:
                    dst = stage / key
                    if key.endswith("/"):
                        dst.mkdir(parents=True, exist_ok=True)
                    else:
                        dst.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(source / key, dst, follow_symlinks=False)
                if entries != inventory(stage):
                    raise ValueError("复制校验失败")
            else:
                unpack(source, stage)
            validate(stage)
            info = read(stage)
            info.update(
                parentId=info["id"],
                id=uuid.uuid4().hex,
                name=target.name,
                created=lib.now(),
            )
            lib.atomic(stage / MARKER, lib.encode(info))
            note(stage, action, source.name)
        snapshot(stage)
        if target.exists():
            raise FileExistsError("新项目的目标路径已被占用")
        stage.rename(target)
    return validate(target)


def command(a):
    target = (
        Path(a.path).expanduser().resolve() if getattr(a, "path", None) else lib.BASE
    )
    if a.action == "create":
        return publish(target)
    if a.action == "check":
        return validate(target)
    if a.action == "import":
        return publish(target, Path(a.source).expanduser().resolve())
    if a.action == "export":
        return export(target)
    if a.action == "copy":
        with lib.lock():
            return publish(target, lib.BASE, "另存项目")
    if a.action == "history":
        return history()
    if a.action == "save":
        with lib.lock():
            cfg = validate(lib.BASE)
            note(lib.BASE, "保存项目", cfg["name"])
            return snapshot(lib.BASE)
    if a.action == "calendar":
        return calendar(a.name, a.id)
    return validate(lib.BASE)
