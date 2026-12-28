import concurrent.futures
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.request
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import library as lib
from server import Handler


class CalendarTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        old = lib.BASE
        self.addCleanup(setattr, lib, "BASE", old)
        self.root = Path(tmp.name)
        lib.BASE = self.root / "库"
        self.event = self.create()
        self.eid = self.event["id"]
        self.folder = lib.find(self.eid)

    def create(self, **kwargs):
        return lib.save_event(
            dict(
                {
                    "date": "2026-12-21",
                    "start": "09:00",
                    "end": "10:00",
                    "title": "搜索评审",
                },
                **kwargs,
            )
        )

    def cli(self, *args):
        env = dict(os.environ, SHIJIA_HOME=str(lib.BASE))
        cmd = [sys.executable, str(lib.ROOT / "shijia.py"), *args]
        return json.loads(subprocess.check_output(cmd, cwd=self.root, env=env))

    def test_identity_archive_and_invalid_time(self):
        other = self.create()
        self.assertNotEqual(other["id"], self.eid)
        edited = lib.save_event(
            {"title": "新标题", "date": "2027-01-01", "revision": 1}, self.eid
        )
        self.assertEqual(self.event["path"], edited["path"])
        with self.assertRaises(lib.Conflict):
            lib.save_event({"date": "2026-12-12", "revision": 1}, self.eid)
        with self.assertRaises(ValueError):
            self.create(end="08:59")
        lib.save_event({"archived": True}, self.eid)
        self.assertEqual(len(lib.catalogue(False)["events"]), 1)
        self.assertTrue(self.folder.exists())
        self.assertEqual(
            self.cli("meetings", "list", "--archived")["events"][0]["id"], self.eid
        )
        lib.save_event({"archived": False}, self.eid)
        self.assertEqual(
            self.cli("meetings", "list", "--from", "2027-01-01")["events"][0]["title"],
            "新标题",
        )

    def test_simultaneous_updates(self):
        before = lib.snapshot(self.folder)
        with concurrent.futures.ThreadPoolExecutor(6) as pool:
            list(pool.map(lambda i: lib.change(self.eid, {"title": str(i)}), range(20)))
        with self.assertRaises(lib.Conflict):
            lib.commit(self.folder, before)
        self.assertEqual(
            sorted(t["id"] for t in lib.read_tasks(self.folder)["tasks"]),
            list(range(1, 21)),
        )
        with self.assertRaises(ValueError):
            lib.change(self.eid, {"state": "pending"}, 1)
        self.assertEqual(lib.read_tasks(self.folder)["tasks"][0]["state"], "todo")

    def test_no_overwrite_and_bad_paths(self):
        for name in ("../a", "x/../../a", ".hidden", "/tmp/file", "abc/./f"):
            with self.assertRaises(ValueError):
                lib.put(self.folder, lib.SOURCES, name, io.BytesIO(b""), 0)
        (self.folder / lib.SOURCES / "link").symlink_to(self.root)
        with self.assertRaises(ValueError):
            lib.put(self.folder, lib.SOURCES, "link/test", io.BytesIO(b"x"), 1)
        with self.assertRaises(ValueError):
            lib.put(self.folder, lib.SOURCES, "fail.txt", io.BytesIO(b"a"), 50)
        self.assertFalse((self.folder / lib.SOURCES / "fail.txt").exists())
        lib.put(self.folder, lib.SOURCES, "a.txt", io.BytesIO(b"a"), 1)
        with self.assertRaises(FileExistsError):
            lib.put(self.folder, lib.SOURCES, "a.txt", io.BytesIO(b"b"), 1)
        self.assertEqual((self.folder / lib.SOURCES / "a.txt").read_bytes(), b"a")

    def test_import_reference_and_search(self):
        tree = self.root / "资料" / "子目录"
        tree.mkdir(parents=True)
        (tree / "逐字稿.txt").write_text("用独立关键词查询")
        (tree / ".hidden").write_text("不导入")
        self.cli("files", "add", self.eid, str(tree.parent))
        self.assertEqual(
            self.cli("files", "list", self.eid)["files"][0]["name"],
            "资料/子目录/逐字稿.txt",
        )
        self.assertEqual(
            self.cli("meetings", "list", "-q", "独立关键词")["events"][0]["id"],
            self.eid,
        )
        ref = self.cli("files", "link", self.eid, str(tree))
        self.assertIn(str(tree), Path(ref["path"]).read_text())
        self.assertEqual(len(list(lib.files(self.folder))), 2)

    def test_importance_roundtrip_and_archive(self):
        item = self.root / "需求.txt"
        item.write_text("保留原始资料")
        self.cli("files", "add", self.eid, item, "--importance", "5")
        self.cli("files", "add", self.eid, item, "--output", "--importance", "2")
        self.cli("files", "note", self.eid, "不要添加推送", "--importance", "5")
        self.cli("files", "link", self.eid, item, "--importance", "4")
        self.cli("tasks", "add", self.eid, "--title", "保留入口", "--importance", "5")
        other = self.create(title="普通会议")
        self.cli("tasks", "add", other["id"], "--title", "低", "--importance", "1")
        self.assertEqual(
            len(self.cli("tasks", "list", "--importance", "5")["tasks"]), 1
        )
        self.assertEqual(
            len(self.cli("files", "list", self.eid, "--importance", "5")["files"]), 2
        )
        self.cli("meetings", "update", self.eid, "--archived")
        self.assertEqual(
            self.cli("meetings", "list", "--importance", "5")["events"], []
        )
        package = self.root / "导出.shijia.zip"
        self.cli("projects", "export", package)
        restored = self.root / "复核"
        self.cli("projects", "import", package, restored)
        lib.BASE = restored
        events = self.cli(
            "meetings", "list", "--importance", "5", "--include-archived"
        )["events"]
        self.assertEqual([e["id"] for e in events], [self.eid])
        matches = events[0]["matches"]
        self.assertEqual([t["title"] for t in matches["tasks"]], ["保留入口"])
        self.assertEqual(len(matches["files"]), 2)
        self.assertEqual(
            {
                (Path(events[0]["path"]) / f["group"] / f["name"]).read_text()
                for f in matches["files"]
            },
            {"不要添加推送", "保留原始资料"},
        )

    def test_importance_conflict_and_clear(self):
        source = self.root / "规则.txt"
        source.write_text("不自动提交")
        self.cli("files", "add", self.eid, source)
        f = lib.snapshot(self.folder)["files"][0]
        self.assertEqual(f["importance"], 0)
        self.cli(
            "files",
            "rate",
            self.eid,
            f["group"],
            f["name"],
            "--importance",
            "5",
            "--previous",
            "0",
            "--mtime",
            f["mtime"],
        )
        with self.assertRaises(lib.Conflict):
            lib.rate_file(self.folder, f["group"], f["name"], 4, previous=0)
        with self.assertRaises(lib.Conflict):
            lib.rate_file(self.folder, f["group"], f["name"], 4, mtime="1")
        for value in (True, -1, 6, 1.5, "5"):
            with self.assertRaises(ValueError):
                lib.rate_file(self.folder, f["group"], f["name"], value)
            with self.assertRaises(ValueError):
                lib.change(self.eid, {"title": "异常", "importance": value})
        self.assertEqual(lib.snapshot(self.folder)["files"][0]["importance"], 5)
        self.assertEqual(lib.snapshot(self.folder)["files"][0]["mtime"], f["mtime"])
        self.cli("files", "rate", self.eid, f["group"], f["name"], "--importance", "0")
        self.assertEqual(lib.snapshot(self.folder)["files"][0]["importance"], 0)
        self.assertEqual(source.read_text(), "不自动提交")

    def test_importance_does_not_reopen_tasks(self):
        self.cli("tasks", "add", self.eid, "--title", "复核", "--criteria", "确认")
        self.cli(
            "tasks", "submit", self.eid, "1", "--by", "开发者", "--result", "已检查"
        )
        snapshot = lib.snapshot(self.folder)
        t = self.cli(
            "tasks",
            "update",
            self.eid,
            "1",
            "--importance",
            "4",
            "--version",
            snapshot["version"],
        )
        self.assertEqual((t["state"], t["submitter"]), ("pending", "开发者"))
        with self.assertRaises(lib.Conflict):
            lib.change(self.eid, {"importance": 5, "version": snapshot["version"]}, 1)
        self.cli(
            "tasks", "update", self.eid, "1", "--state", "done", "--opinion", "通过"
        )
        t = self.cli("tasks", "update", self.eid, "1", "--importance", "5")
        self.assertEqual(
            (t["state"], t["opinion"], t["importance"]), ("done", "通过", 5)
        )
        t = self.cli("tasks", "update", self.eid, "1", "--importance", "0")
        self.assertNotIn("importance", t)
        self.assertEqual(t["state"], "done")

    def test_http_files(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        host = f"http://127.0.0.1:{server.server_port}"
        url = f"{host}/m/{self.eid}/"
        headers = {"Origin": host, "X-Shijia": "local"}
        path = quote("原始资料/一层/记录.mp4")
        req = urllib.request.Request(
            url + "import/" + path, data=b"0123456789", headers=headers
        )
        with urllib.request.urlopen(req) as r:
            self.assertEqual(r.status, 200)
        for header, expected in [
            ("bytes=1-3", b"123"),
            ("bytes=7-", b"789"),
            ("bytes=-2", b"89"),
        ]:
            req = urllib.request.Request(
                url + "media/" + path, headers={"Range": header}
            )
            with urllib.request.urlopen(req) as r:
                self.assertEqual(r.status, 206)
                self.assertEqual(r.read(), expected)
        f = self.folder / lib.SOURCES / "记录.docx"
        with zipfile.ZipFile(f, "w") as doc:
            doc.writestr("word/document.xml", "<doc><p><t>会议结论</t></p></doc>")
        with urllib.request.urlopen(url + "text/" + quote("原始资料/记录.docx")) as r:
            self.assertEqual(r.read().decode(), "会议结论")
        with self.assertRaises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(urllib.request.Request(url + "tasks", data=b"{}"))
        with err.exception as response:
            self.assertEqual(response.code, 403)

    def test_agent_project_roundtrip(self):
        project = self.root / "业务代码"
        project.mkdir()
        target = project / "search.py"
        target.write_text("def hint(count): return ''\n")
        lib.save_event({"project": str(project)}, self.eid)
        (self.folder / lib.SOURCES / "记录.txt").write_text(
            "09:18 无结果时提示更换关键词"
        )
        event = self.cli("meetings", "show", self.eid)
        self.assertEqual(Path(event["event"]["project"]), project)
        source = Path(event["path"]) / lib.SOURCES / event["files"][0]["name"]
        self.assertIn("更换关键词", source.read_text())
        task = self.cli(
            "tasks",
            "add",
            self.eid,
            "--title",
            "空结果提示",
            "--source",
            "记录.txt 09:18",
            "--criteria",
            "0 条时提示，其他情况无提示",
            "--by",
            "Codex",
        )
        tid = str(task["id"])
        self.cli("tasks", "update", self.eid, tid, "--state", "doing", "--by", "Codex")
        target.write_text(
            "def hint(count): return '请更换关键词' if count == 0 else ''\n"
        )
        subprocess.check_call(
            [
                sys.executable,
                "-c",
                "from search import hint; assert hint(0)=='请更换关键词'; assert hint(1)==''",
            ],
            cwd=project,
        )
        result = Path(event["path"]) / lib.OUTPUTS / "开发结果.md"
        result.write_text("修改 search.py，空结果与非空结果断言均通过")
        self.cli(
            "tasks",
            "submit",
            self.eid,
            tid,
            "--by",
            "Codex",
            "--result",
            result.read_text(),
            "--proof",
            result.name,
        )
        self.assertEqual(lib.catalogue()["events"][0]["status"], "pending")
        self.cli(
            "tasks",
            "update",
            self.eid,
            tid,
            "--state",
            "done",
            "--opinion",
            "测试复核通过",
        )
        self.assertEqual(self.cli("tasks", "list", "--unfinished")["tasks"], [])
        self.assertEqual(lib.catalogue()["events"][0]["status"], "done")
        self.assertEqual(source.read_text(), "09:18 无结果时提示更换关键词")

    def test_bad_record_isolated(self):
        self.create(title="正常会议")
        (self.folder / lib.TASKS).write_text("{")
        data = lib.catalogue()
        self.assertEqual(len(data["errors"]), 1)
        self.assertEqual(data["events"][0]["title"], "正常会议")


if __name__ == "__main__":
    unittest.main()
