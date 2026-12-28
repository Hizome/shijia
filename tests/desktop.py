"""Verify the ZIP, native window, private service lifetime and standalone CLI."""

import json
import os
import subprocess
import tempfile
import zipfile
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory(prefix="时夹 测试 ") as work:
    temp = Path(work)
    archive = root / "dist/时夹-macOS-arm64.zip"
    with zipfile.ZipFile(archive) as release:
        assert release.testzip() is None
        assert all(name.startswith("时夹.app/") for name in release.namelist())
    subprocess.run(["ditto", "-x", "-k", archive, temp], check=True)
    package = temp / "时夹.app"
    subprocess.run(["codesign", "--verify", "--deep", "--strict", package], check=True)
    backend = package / "Contents/Resources/shijia"
    for name in ("AGENTS.md", "LICENSE"):
        assert (backend.parent / name).read_bytes() == (root / name).read_bytes()
    exe = package / "Contents/MacOS/Shijia"
    store = temp / "资料"
    store.mkdir()
    env = dict(os.environ, SHIJIA_HOME=str(store), PATH="/usr/bin:/bin:/usr/sbin:/sbin")

    def cli(*args):
        return json.loads(subprocess.check_output([backend, *args], cwd=temp, env=env))

    subprocess.run([exe, "--self-check"], cwd=temp, env=env, check=True, timeout=35)
    assert not cli("meetings", "list")["events"]
    isolated = env.copy()
    isolated.pop("SHIJIA_HOME")
    isolated["HOME"] = str(temp)
    config = temp / "Library/Application Support/时夹/资料库路径.txt"
    config.parent.mkdir(parents=True, exist_ok=True)
    for name in ("项目A", "项目B", "项目A"):
        project = temp / name
        if not project.is_dir():
            cli("projects", "create", project)
        config.write_text(str(project) + "\n")
        restored = json.loads(
            subprocess.check_output(
                [backend, "projects", "check"], env=isolated, cwd=temp
            )
        )
        assert restored["name"] == name
        with subprocess.Popen(
            [backend, "--desktop-service"],
            cwd=temp,
            env=isolated,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        ) as restart:
            try:
                assert (
                    Path(json.loads(restart.stdout.readline())["library"])
                    == project.resolve()
                )
            finally:
                restart.stdin.close()
                assert restart.wait(timeout=4) == 0
    print("PASS isolated config · restart on A / B / A")
    record = cli(
        "meetings",
        "create",
        "--date",
        "2026-12-10",
        "--start",
        "09:00",
        "--end",
        "10:00",
        "--title",
        "隔离测试",
    )
    eid = record["id"]
    meeting = Path(record["path"])
    guide = (meeting / "AGENTS.md").read_text()
    assert f"meetings show {eid}" in guide and "{cli}" not in guide
    # Follow the release instructions from a meeting with a different default project.
    read_steps = guide.split("```sh\n", 1)[1].split('"$cli" tasks add', 1)[0]
    output = subprocess.check_output(
        ["/bin/sh", "-ec", read_steps],
        cwd=meeting,
        env=dict(isolated, cli=str(backend)),
        text=True,
    )
    project, offset = json.JSONDecoder().raw_decode(output)
    selected = json.loads(output[offset:])
    assert project["path"] == str(store.resolve())
    assert selected["workspace"]["id"] == project["id"]
    assert selected["event"]["id"] == eid
    assert Path(selected["cli"]).samefile(backend)
    print("PASS offline guide · app CLI from a non-default location · pinned project")
    source = temp / "会议笔记.txt"
    source.write_text("需求一")
    cli("files", "add", eid, source)
    cli("tasks", "add", eid, "--by", "Codex", "--title", "需求一", "--criteria", "完成")
    with subprocess.Popen(
        [backend, "--desktop-service"],
        cwd=temp,
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    ) as proc:
        try:
            session = json.loads(proc.stdout.readline())
            url = f"http://127.0.0.1:{session['port']}/m/{eid}/meeting"
            try:
                urlopen(url, timeout=3)
                raise AssertionError("Desktop endpoint must require the session cookie")
            except HTTPError as err:
                with err:
                    assert err.code == 403

            def snapshot():
                with urlopen(
                    Request(url, headers={"Cookie": "shijia=" + session["token"]}),
                    timeout=3,
                ) as r:
                    return json.load(r)

            assert snapshot()["tasks"][0]["title"] == "需求一"
            assert Path(snapshot()["cli"]).samefile(backend)
            cli("tasks", "submit", eid, "1", "--result", "已完成", "--proof", "待验收")
            assert snapshot()["tasks"][0]["state"] == "pending"
            assert snapshot()["files"][0]["name"] == "会议笔记.txt"
        finally:
            proc.stdin.close()
            assert proc.wait(timeout=4) == 0
    assert cli("meetings", "show", eid)["tasks"][0]["state"] == "pending"
    report = temp / "验证报告.md"
    report.write_text("离线验收记录")
    cli("files", "add", eid, report, "--output")
    version = cli("meetings", "show", eid)["version"]
    accepted = cli(
        "tasks",
        "update",
        eid,
        "1",
        "--state",
        "done",
        "--opinion",
        "复核通过",
        "--version",
        version,
    )
    assert accepted["state"] == "done"
    cli("tasks", "update", eid, "1", "--importance", "5")
    cli("files", "rate", eid, "原始资料", source.name, "--importance", "5")
    cli("files", "note", eid, "桌面端规则", "--importance", "5")
    matches = cli("meetings", "list", "--importance", "5")["events"][0]["matches"]
    assert matches["tasks"][0]["state"] == "done"
    assert len(matches["files"]) == 2
    print("PASS bundled CLI · rated task, file and quick note")
    assert (meeting / "工作文档" / report.name).read_bytes() == report.read_bytes()
    subprocess.run(["codesign", "--verify", "--deep", "--strict", package], check=True)
    print(
        "PASS unpacked desktop · CLI · private service · persistence · shutdown · signature"
    )
