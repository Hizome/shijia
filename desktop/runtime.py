"""Build an isolated CPython runtime from the local python-build-standalone."""

from pathlib import Path
import shutil
import sys
import zipfile

src = Path(sys.base_prefix)
dst = Path(sys.argv[1])
stdlib = src / "lib/python3.12"
assert sys.version_info[:2] == (3, 12) and (src / "BUILD").is_file(), (
    "Use a standalone CPython 3.12 installation"
)
(dst / "bin").mkdir(parents=True)
(dst / "lib/python3.12/lib-dynload").mkdir(parents=True)
shutil.copy2(src / "bin/python3.12", dst / "bin/python3")
shutil.copy2(stdlib / "LICENSE.txt", dst / "Python-LICENSE.txt")
(dst / "Runtime.txt").write_text(
    f"CPython {sys.version.split()[0]} · python-build-standalone {(src / 'BUILD').read_text().strip()}\nStandard library packaged as a ZIP subset. No pip or third-party packages.\n"
)
skip = {
    "test",
    "tests",
    "site-packages",
    "ensurepip",
    "venv",
    "tkinter",
    "idlelib",
    "turtledemo",
    "lib2to3",
    "pydoc_data",
    "distutils",
}
with zipfile.ZipFile(
    dst / "lib/python312.zip", "w", zipfile.ZIP_DEFLATED, compresslevel=9
) as z:
    for source in sorted(stdlib.rglob("*.py")):
        name = source.relative_to(stdlib)
        if not set(name.parts).intersection(skip):
            z.write(source, name.as_posix())
