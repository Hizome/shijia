import os
import json
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class ProjectTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.project = self.root / "原项目"
        self.package = self.root / "时夹.shijia.zip"
        self.cli("projects", "create", self.project)

    def cli(self, *args, base=None, fail=False):
        result = subprocess.run(
            [sys.executable, ROOT / "shijia.py", *args],
            capture_output=True,
            env=dict(os.environ, SHIJIA_HOME=str(base or self.project)),
        )
        if fail:
            self.assertNotEqual(result.returncode, 0)
            return
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        return json.loads(result.stdout)

    def test_roundtrip(self):
        cal = self.cli("projects", "calendar", "飞书讨论")
        eid = self.cli(
            "meetings",
            "create",
            "--date",
            "2026-03-03",
            "--start",
            "09:00",
            "--end",
            "10:00",
            "--title",
            "测试会议",
            "--calendar",
            cal["id"],
        )["id"]
        self.cli(
            "meetings",
            "create",
            "--date",
            "2026-03-05",
            "--start",
            "09:00",
            "--end",
            "10:00",
            "--title",
            "第二场",
        )
        self.cli(
            "tasks",
            "add",
            eid,
            "--title",
            "跟进",
            "--criteria",
            "核对",
            "--by",
            "Codex",
        )
        self.cli("tasks", "submit", eid, "1", "--result", "待核对")
        self.cli("tasks", "update", eid, "1", "--state", "back", "--opinion", "请补测")
        file = self.root / "原始文件.txt"
        file.write_text("会议原文")
        self.cli("files", "add", eid, file)
        self.cli("files", "link", eid, file)
        self.cli("meetings", "update", eid, "--archived")
        self.cli("projects", "save")
        self.cli("projects", "export", self.package)
        orig = self.cli("projects", "check")
        for path in [self.package, self.project]:
            target = self.root / ("导入" + path.name)
            data = self.cli("projects", "import", path, target)
            self.assertNotEqual(orig["id"], data["id"])
            self.assertEqual(data["references"], 1)
            self.assertEqual(data["meetings"], 2)
            self.assertEqual(data["calendars"], orig["calendars"])
            restored = self.cli("meetings", "show", eid, base=target)
            self.assertEqual(restored["tasks"][0]["opinion"], "请补测")
            self.assertTrue(restored["event"]["archived"])
            self.assertEqual(restored["event"]["calendar"], cal["id"])
            self.assertEqual(
                (Path(restored["path"]) / "原始资料" / file.name).read_text(),
                "会议原文",
            )
            log = self.cli("projects", "history", base=target)
            self.assertTrue(any("请补测" in row["detail"] for row in log))
            self.assertTrue(any(row["action"] == "导入资料" for row in log))
            self.cli("meetings", "update", eid, "--title", "另一个标题", base=target)
            self.assertEqual(
                self.cli("meetings", "show", eid)["event"]["title"], "测试会议"
            )

    def test_invalid_source_and_no_replace(self):
        plain = self.root / "普通目录"
        plain.mkdir()
        (plain / "内容").write_text("保留")
        self.cli("projects", "check", plain, fail=True)
        self.cli("projects", "import", plain, self.root / "目标", fail=True)
        self.cli("projects", "copy", plain, fail=True)
        self.assertEqual([x.name for x in plain.iterdir()], ["内容"])
        self.assertFalse((self.root / "目标").exists())
        self.cli("projects", "export", self.package)
        previous = self.package.read_bytes()
        self.cli("projects", "export", self.package, fail=True)
        self.assertEqual(previous, self.package.read_bytes())
        with zipfile.ZipFile(self.package, "a") as z:
            z.writestr("extra.txt", "unexpected")
        self.cli("projects", "import", self.package, self.root / "目标", fail=True)
        self.assertFalse((self.root / "目标").exists())
        self.cli("projects", "check")

    def test_legacy_and_configuration(self):
        legacy = self.root / "旧版"
        self.cli(
            "meetings",
            "create",
            "--date",
            "2026-01-01",
            "--start",
            "10:00",
            "--end",
            "11:00",
            "--title",
            "旧事件",
            base=legacy,
        )
        (legacy / "shijia.json").unlink()
        (legacy / "操作记录.jsonl").unlink()
        self.cli("projects", "save", base=legacy)
        self.assertEqual(self.cli("projects", "check", base=legacy)["meetings"], 1)
        p = legacy / "shijia.json"
        cfg = json.loads(p.read_bytes())
        cfg["version"] = 998
        p.write_text(json.dumps(cfg))
        self.cli("projects", "check", legacy, fail=True)
        self.cli("projects", "import", legacy, self.root / "无效", fail=True)
        self.assertFalse((self.root / "无效").exists())


if __name__ == "__main__":
    unittest.main()
