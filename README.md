# 时夹 · Shijia

**用日历管理本地文件，让会议里的需求一路跟到验收。**

还记得上周一上午九点开的会，却想不起逐字稿存在哪儿？在时夹里，点开那一小时，就能看到原始资料、讨论中提出的需求、开发结果和还没验收的任务。

![时夹周视图，选中搜索需求评审后，右侧显示三份资料和三项任务](docs/week.png)

*图中为演示数据。仓库不包含个人会议资料。*

## 下载 macOS 应用

[下载最新 Release](https://github.com/Hizome/shijia/releases/latest) 中名称含 `macOS-arm64` 的 ZIP，解压后把 **时夹.app** 放入「应用程序」。适用于 Apple 芯片和 macOS 13 及以上。应用已包含运行时、命令行工具和 AI 操作指南。构建使用本地签名，未经 Apple 公证，首次启动可能受到系统限制。

打开项目后，选中会议，点「给 Codex 的指令」即可把当前会议、工具和指南路径一起复制给本地 Agent。也可以从「文件」菜单单独复制 AI 操作指南路径。详见[从 Release 使用时夹](AGENTS.md)。

## 从一场会议开始

1. **建事件。** 在周历上从 09:00 拖到 10:00，输入会议名称，选择所属日历。一次微信群讨论也可以单独建事件。
2. **放资料。** 在右侧「随手记」输入文字或粘贴飞书链接，点击「添加一条」或按 ⌘ + Enter，接着写下一条。录音、录像、逐字稿和文件夹可以直接拖进事件。大文件可保留在原位置，只记录路径。
3. **整理任务。** 手动填写任务和验收标准，或把会议路径交给外部 Codex。每条任务都可以标明文件名和原文时间戳。
4. **核对结果。** 在会议里查看改动和测试证据，选择通过或退回。进度只统计已通过验收的任务。

## 按重要性回查决定

会议侧栏和详情页的每个文件、随手记和任务都可以独立标记。**1 灰蓝、2 绿色、3 蓝色、4 橙色、5 红色**，数字越大越重要。默认未标记，点击数字可以改级或清除。在「搜索事件」里选择等级即可跨会议查找。仅改重要性不会改变任务的验收状态。

例如，希望在开发前找出所有 5 级资料，包括归档会议和已完成任务，可以对本地 Agent 说：

> 请查阅这个时夹项目中全部 5 级资料和任务，包含归档会议。逐条核对原文，找出与这次需求冲突的决定，附会议日期、标题、文件位置和任务编号。先列出供我确认的规则，不修改代码。

命令行运行 `./shijia meetings list --importance 5 --include-archived` 可获取逐场会议的匹配清单。详见 [Agent 指南](AGENTS.md)。

## 从源码开始

在 macOS 上安装 Python 3.9 或更高版本即可从源码试用。以下命令使用独立的临时项目，避免混入已有资料。

```sh
git clone https://github.com/Hizome/shijia.git
cd shijia
export SHIJIA_HOME="$(mktemp -d)/初次体验"
./shijia projects create "$SHIJIA_HOME"
./shijia serve --open
```

这是本机浏览器预览，按 **Ctrl+C** 停止。临时目录可能被系统清理，正式使用时请选择长期保存的位置。

### 构建 macOS 桌面应用

桌面版面向 Apple Silicon，构建目标为 macOS 13 及以上。需要 Xcode Command Line Tools 和 arm64 版的 **python-build-standalone 3.12**。若已用 uv 安装该运行时，构建脚本会检查本机默认路径。其他安装位置可通过 `SHIJIA_BUILD_PYTHON` 指定解释器。

```sh
./desktop/build.sh
open dist/时夹.app
```

构建会生成带独立运行时的 `dist/时夹.app` 和 `dist/时夹-macOS-arm64.zip`。桌面版使用 AppKit 和 WebKit，在本机启动私有服务。构建产物使用本地签名，未做 Apple 公证。预编译程序在 GitHub Releases 提供。

## 项目和数据

一个时夹项目对应一个文件夹，可以有多本日历。**打开项目**直接使用原目录，**导入项目**会从项目文件夹或导出的 ZIP 创建独立副本。切换时，原项目保留在原处。

```text
工作日历/
├── shijia.json           项目标识、版本和日历列表
├── AGENTS.md             外部 Agent 操作说明
├── 操作记录.jsonl
├── 项目清单.json          手动保存时的文件校验清单
└── 2026-12-21_0900_搜索评审_<ID>/
    ├── event.json        时间、日历和关联的代码项目
    ├── AGENTS.md
    ├── 任务.json          任务、进度及验收历史
    ├── 原始资料/
    └── 工作文档/
```

导出的项目包包含本地资料和记录。**原地引用的文件、关联的代码仓库只保留路径**，需要另外备份。建议将真实资料库放在源码目录之外。

## 交给 Codex 或其他 Agent

**[AI 操作指南（AGENTS.md）](AGENTS.md)** 给外部 Agent 说明怎样定位资料库和会议、查阅原件、避免重复建任务，以及如何把开发结果和验收意见写回同一场会议。

时夹不需要模型 API Key。可以复制会议路径，在已有的 Codex 会话里发出这样的请求：

> 请读取这场会议的 AGENTS.md 和全部原始资料，把需求按来源写入任务清单。有歧义的地方单独列出，这次先不要修改代码。

外部 Agent 可以通过文件系统和 CLI 继续工作，即使桌面应用已退出。长任务开始前，建议用 `SHIJIA_HOME` 固定项目目录并检查项目 ID，避免操作到切换后的项目。

```sh
./shijia projects check
./shijia meetings list --last-week
./shijia meetings list --query 搜索
./shijia tasks list --unfinished
```

时夹目前不自动抓取飞书或微信消息，不内置录音转写。查看 [使用手册](docs/usage.md)、[项目操作说明模板](project-guide.md) 和 [会议操作说明模板](meeting-guide.md)。

## 测试

```sh
python3 -m unittest discover -s tests -v
# 完成桌面构建后
python3 tests/desktop.py
# 已安装 playwright-core 和 Google Chrome 时
node tests/calendars.cjs
node tests/flow.cjs
node tests/notes.cjs
node tests/importance.cjs
```

测试使用隔离目录，覆盖项目导入导出、任务回写、并发修改、资料保护和桌面项目切换。

## 开源许可

时夹的源码和文档采用 [MIT 许可证](LICENSE)。公开仓库不包含用户的本地资料库。第三方运行时和依赖沿用各自的许可证。
