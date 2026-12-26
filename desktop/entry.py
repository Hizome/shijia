"""Private desktop entry point and the bundled, offline CLI."""

import json
import os
from pathlib import Path
import runpy
import sys
import threading
import secrets
from http.cookies import SimpleCookie
from http.server import ThreadingHTTPServer

root = Path(__file__).resolve().parent
sys.path.insert(0, str(root))
support = Path.home() / "Library/Application Support/时夹"
config = support / "资料库路径.txt"
base = (
    Path(
        os.environ.get("SHIJIA_HOME")
        or (config.read_text().strip() if config.exists() else str(support / "资料库"))
    )
    .expanduser()
    .resolve()
)
if not base.is_dir() and sys.argv[1:2] != ["projects"]:
    if config.exists() or os.environ.get("SHIJIA_HOME"):
        sys.exit(f"找不到资料库 {base}。请确认磁盘已连接或检查 {config}。")
    base.mkdir(parents=True, exist_ok=True)
os.environ["SHIJIA_HOME"] = str(base)
os.environ["SHIJIA_BUNDLED_CLI"] = str(root / "shijia")

if sys.argv[1:] != ["--desktop-service"]:
    runpy.run_path(str(root / "shijia.py"), run_name="__main__")
    sys.exit(0)

import server  # noqa: E402

if os.environ.get("SHIJIA_EXPECT_PROJECT"):
    server.projects.read(base)
with server.lib.lock():
    server.projects.note(base,"打开项目",server.projects.read(base)["name"])

token = secrets.token_hex(32)


class DesktopHandler(server.Handler):
    def route(self, post):
        cookies = SimpleCookie(self.headers.get("Cookie", ""))
        session = cookies.get("shijia")
        if not session or not secrets.compare_digest(session.value, token):
            return self.send_error(403)
        super().route(post)


def wait_for_parent(httpd):
    # EOF also arrives if macOS force-quits the window process.
    sys.stdin.buffer.read(1)
    httpd.shutdown()


with ThreadingHTTPServer(("127.0.0.1", 0), DesktopHandler) as httpd:
    print(
        json.dumps({"port": httpd.server_port, "token": token, "library": str(base)}),
        flush=True,
    )
    threading.Thread(target=wait_for_parent, args=(httpd,), daemon=True).start()
    httpd.serve_forever(poll_interval=0.15)
