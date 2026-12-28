"""Loopback HTTP interface. Only named assets and meeting files are served."""

import hashlib
import json
import re
import subprocess
import xml.etree.ElementTree as ET
import zipfile
from http.server import BaseHTTPRequestHandler
from urllib.parse import parse_qs, quote, unquote, urlsplit

import library as lib
import projects

WEB = lib.ROOT / "web"
INDEX = lib.CalendarIndex()
MEDIA = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".pdf": "application/pdf",
}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def headers_for(self, size, kind, code=200):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'",
        )

    def send(self, data, kind="application/json", code=200):
        raw = data if isinstance(data, bytes) else lib.encode(data)
        self.headers_for(len(raw), kind + "; charset=utf-8", code)
        self.end_headers()
        self.wfile.write(raw)

    def media(self, p, download):
        size = p.stat().st_size
        kind = "application/octet-stream" if download else MEDIA[p.suffix.lower()]
        first, last = 0, size - 1
        byte_range = self.headers.get("Range")
        if byte_range:
            m = re.fullmatch(r"bytes=(\d*)-(\d*)", byte_range)
            if not m or not any(m.groups()):
                return self.send_error(416)
            first = int(m[1]) if m[1] else max(0, size - int(m[2]))
            if m[1] and m[2]:
                last = min(last, int(m[2]))
            if last < first:
                return self.send_error(416)
        self.headers_for(last - first + 1, kind, 206 if byte_range else 200)
        if byte_range:
            self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
        self.send_header("Accept-Ranges", "bytes")
        if download:
            self.send_header(
                "Content-Disposition", "attachment; filename*=UTF-8''" + quote(p.name)
            )
        self.end_headers()
        with p.open("rb") as f:
            f.seek(first)
            while first <= last:
                chunk = f.read(min(256 * 1024, last - first + 1))
                if not chunk:
                    break
                self.wfile.write(chunk)
                first += len(chunk)

    def route(self, post):
        host = f"127.0.0.1:{self.server.server_port}"
        origin = "http://" + host
        if (
            self.headers.get("Host") != host
            or self.headers.get("Origin", origin) != origin
        ):
            return self.send_error(403)
        if post and (
            self.headers.get("Origin") != origin
            or self.headers.get("X-Shijia") != "local"
        ):
            return self.send_error(403)
        url = urlsplit(self.path)
        path = url.path
        params = {k: v[0] for k, v in parse_qs(url.query).items()}
        length = int(self.headers.get("Content-Length", "0"))

        def body():
            if not 0 < length < 32 * 1024 * 1024:
                raise ValueError("请求体为空或超过 32 MB")
            return json.loads(self.rfile.read(length))

        if path == "/project/history" and not post:
            return self.send(projects.history())
        if path == "/project/calendar" and post:
            data = body()
            return self.send(projects.calendar(data["name"], data.get("id")))
        if not post:
            if path == "/favicon.ico":
                return self.send(b"", code=204)
            if path in (
                "/",
                "/calendar.js",
                "/calendar.css",
                "/shared.js",
                "/detail.js",
                "/detail.css",
                "/importance.css",
            ):
                asset = WEB / (path[1:] or "index.html")
                return self.send(
                    asset.read_bytes(),
                    {
                        ".html": "text/html",
                        ".css": "text/css",
                        ".js": "text/javascript",
                    }[asset.suffix],
                )
            if path == "/events" and not params:
                data = INDEX.read()
                raw = json.dumps(
                    data, ensure_ascii=False, separators=(",", ":")
                ).encode()
                tag = hashlib.sha256(raw).hexdigest()
                unchanged = self.headers.get("X-Version") == tag
                self.headers_for(
                    0 if unchanged else len(raw),
                    "application/json",
                    204 if unchanged else 200,
                )
                self.send_header("X-Version", tag)
                self.end_headers()
                if not unchanged:
                    self.wfile.write(raw)
                return
            if path == "/events":
                return self.send(
                    lib.catalogue(
                        params.get("archive") == "1",
                        params.get("from"),
                        params.get("to"),
                        params.get("q", ""),
                        importance=int(params["importance"])
                        if "importance" in params
                        else None,
                    )
                )
        if post and path == "/events":
            return self.send(lib.save_event(body()))
        m = re.fullmatch(r"/m/([a-f0-9]{12})/(.*)", path)
        if not m:
            return self.send_error(404)
        eid, action = m.groups()
        folder = lib.find(eid)
        if post:
            if action == "event":
                return self.send(lib.save_event(body(), eid))
            if action == "importance":
                data = body()
                if "task" in data:
                    if not data.get("version"):
                        raise ValueError("请先读取最新任务版本")
                    return self.send(
                        lib.change(
                            eid,
                            {
                                "by": "我",
                                "version": data["version"],
                                "importance": data["importance"],
                            },
                            data["task"],
                        )
                    )
                return self.send(
                    lib.rate_file(
                        folder,
                        data["group"],
                        data["name"],
                        data["importance"],
                        previous=data["previous"],
                        mtime=data["mtime"],
                    )
                )
            if action == "tasks":
                data = body()
                with lib.lock():
                    lib.commit(folder, data)
                    result = lib.snapshot(folder)
                return self.send(result)
            if action.startswith("import/"):
                group, name = map(unquote, action.split("/", 2)[1:])
                level = int(params["importance"]) if "importance" in params else None
                return self.send(
                    lib.put(folder, group, name, self.rfile, length, level)
                )
            if action == "reference":
                return self.send(lib.reference(folder, body()["path"]))
            if action == "reveal":
                data = body()
                target = (
                    lib.file_path(folder, data["group"], data["name"])
                    if data.get("name")
                    else folder
                )
                subprocess.Popen(
                    ["/usr/bin/open"]
                    + (["-R"] if target != folder else [])
                    + [str(target)]
                )
                return self.send(True)
        else:
            if not action:
                return self.send((WEB / "detail.html").read_bytes(), "text/html")
            if action == "meeting":
                return self.send(lib.snapshot(folder))
            if action.startswith(("text/", "media/", "download/")):
                mode, group, name = map(unquote, action.split("/", 2))
                p = lib.file_path(folder, group, name)
                if mode != "text":
                    return self.media(p, mode == "download")
                if p.suffix.lower() == ".docx":
                    with zipfile.ZipFile(p) as doc:
                        entry = doc.getinfo("word/document.xml")
                        if entry.file_size > 12_000_000:
                            raise ValueError("文档过大")
                        tree = ET.fromstring(doc.read(entry))
                        text = "\n".join(
                            "".join(t.text or "" for t in para.iterfind(".//{*}t"))
                            for para in tree.iterfind(".//{*}p")
                        )
                        return self.send(text.encode(), "text/plain")
                with p.open("rb") as f:
                    return self.send(f.read(2 * 1024 * 1024), "text/plain")
        self.send_error(404)

    def handle_request(self, post):
        try:
            self.route(post)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except FileExistsError:
            self.send("同名文件已存在，未覆盖", code=409)
        except lib.Conflict as err:
            self.send(str(err), code=409)
        except (
            ValueError,
            TypeError,
            AttributeError,
            KeyError,
            OSError,
            zipfile.BadZipFile,
            ET.ParseError,
        ) as err:
            self.send(str(err), code=400)

    def do_GET(self):
        self.handle_request(False)

    def do_POST(self):
        self.handle_request(True)
