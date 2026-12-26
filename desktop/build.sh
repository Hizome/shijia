#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PY="${SHIJIA_BUILD_PYTHON:-$HOME/.local/share/uv/python/cpython-3.12-macos-aarch64-none/bin/python3.12}"
test -x "$PY" || { echo "需要 SHIJIA_BUILD_PYTHON 指向 python-build-standalone 3.12 arm64" >&2; exit 1; }
mkdir -p dist
stage=$(mktemp -d "$ROOT/dist/.build.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
app="$stage/时夹.app"
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res"
cp desktop/Info.plist "$app/Contents/"
cp projects.py project-guide.md library.py server.py shijia.py meeting-guide.md desktop/entry.py "$res"
cp desktop/cli "$res/shijia"
chmod +x "$res/shijia"
mkdir "$res/web"
cp web/*.html web/*.js web/*.css "$res/web/"
"$PY" desktop/runtime.py "$res/runtime"
codesign --force --sign - --timestamp=none "$res/runtime/bin/python3"
icons="$stage/Shijia.iconset"
mkdir "$icons"
xcrun swift desktop/Icon.swift "$stage/icon.png"
for n in 16 32 128 256 512; do
  sips -z "$n" "$n" "$stage/icon.png" --out "$icons/icon_${n}x${n}.png" >/dev/null
  sips -z "$((2*n))" "$((2*n))" "$stage/icon.png" --out "$icons/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$res/Shijia.icns"
xcrun swiftc -swift-version 5 -parse-as-library -Osize -target arm64-apple-macos13.0 desktop/main.swift -o "$app/Contents/MacOS/Shijia"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict --verbose=2 "$app"
mkdir "$stage/check"
SHIJIA_HOME="$stage/check" "$res/shijia" meetings list > /dev/null
SHIJIA_HOME="$stage/check" "$app/Contents/MacOS/Shijia" --self-check
ditto -c -k --keepParent --norsrc "$app" "$stage/时夹-macOS-arm64.zip"
if [[ -e dist/时夹.app ]]; then
  test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' dist/时夹.app/Contents/Info.plist)" = local.harry.shijia
  mv dist/时夹.app "$stage/previous.app"
fi
mv "$app" dist/
mv "$stage/时夹-macOS-arm64.zip" dist/
du -sh dist/时夹*
