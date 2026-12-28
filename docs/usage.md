# 时夹使用手册

在周历中选择一个时间段，给它一个名字，就得到一个本地文件夹。把材料拖到日历方块，或点开后粘贴聊天文字和截图。外部 Codex、其他 Agent 和人在操作同一套文件。

## macOS 桌面版

从 [GitHub Releases](https://github.com/Hizome/shijia/releases/latest) 下载 macOS-arm64 应用 ZIP 并解压。若安装在 `/Applications`，下文命令中的 `~/Applications` 请改为 `/Applications`。在「文件」菜单点「复制 AI 操作指南路径」即可获得包内 `Contents/Resources/AGENTS.md` 的实际路径。会议里的「给 Codex 的指令」会一并提供指南和命令行工具路径。

优先启动 `~/Applications/时夹.app`。双击或在 Spotlight 搜索“时夹”。适用于 Apple 芯片，构建目标 macOS 13 及以上。桌面版通过 AppKit 独立窗口承载 WebKit 日历，自带 Python 3.12 运行时。不启动外部浏览器，不需要 Homebrew、终端或系统 Python。后台服务仅监听本机随机端口，独立窗口持有临时会话凭证。关闭主窗口或按 ⌘Q 时一并退出。

- ⌘N 新建事件，⌘1 返回日历，⌘O 打开项目，⇧⌘O 在 Finder 中打开项目目录。文件菜单还可复制资料库和命令行工具的路径。
- `~/Library/Application Support/时夹/资料库路径.txt` 记录上次打开的项目路径。会议、任务和附件均留在应用包外。移动资料库前先退出应用，移动后将文件改成新的绝对路径，命令行也应指向同一目录。没有路径配置的新安装默认使用 `~/Library/Application Support/时夹/资料库`。环境变量 SHIJIA_HOME 优先于上述配置。
- 独立命令行可以直接运行 `"$HOME/Applications/时夹.app/Contents/Resources/shijia" meetings list`。源目录的 ./shijia 和应用内置工具都会按配置读取目前打开的项目。
- 从源码构建后，安装包位于 `dist/时夹-macOS-arm64.zip`。更新时先退出桌面版，解压后将时夹.app 替换至相同位置，保留资料库和路径配置。本地 ad hoc 签名，无 Apple Developer ID 签名或公证。
- 构建时使用 Xcode Command Line Tools、swiftc 与本机的 python-build-standalone 3.12 arm64。必要时通过 SHIJIA_BUILD_PYTHON 指向其 bin/python3.12。运行 `desktop/build.sh` 生成应用和 ZIP。运行 `python3 tests/desktop.py` 验证解压、签名、WebKit 读写、独立 CLI 和退出，测试使用临时目录。正式包不含会议和测试资料。

## 项目管理（1.1）

点击左上项目名或 macOS「项目」菜单。每个项目是独立的本地目录，可包含多本日历。打开后可在「项目日历」处添加和重命名日历，选择某本日历后创建的事件默认属于它。点击左侧「事件」跨周查找，点击「操作记录」汇总项目、日历、会议、文件和任务的操作。历史不追踪直接在 Finder 中编辑的每一次动作。

| 操作 | 结果 |
| --- | --- |
| ⇧⌘N 新建 | 创建一个新的项目目录并切换 |
| ⌘O 打开 | 选择已有项目目录或其中的 shijia.json，在原位置操作 |
| ⌘S 保存 | 日常修改自动写入。手动保存会重新校验项目并生成文件清单 |
| ⇧⌘S 另存为 | 复制到一个新目录，使用新项目 ID 并切换到副本 |
| ⌘E 导出 | 生成 .shijia.zip 包，保留当前项目 |
| ⌘I 导入 | 选择项目文件夹或导出的 ZIP，校验后在新目录中打开独立副本 |

原始资料、工作文档、归档会议和记录跟随项目复制。原地引用及关联项目仅记录路径，移动前确认外部原件可访问。项目包中有本地路径与会议资料，应按内部资料保管。根目录 shijia.json 是格式标识、版本、项目 ID、名称和日历清单，操作记录.jsonl 保存项目变更，每场会议的任务.json 保存任务历史。项目清单.json 代表最近一次手动保存时的快照，后续操作会继续写入原文件。导出包另生成独立清单，导入会复核。

CLI 示例可使用 ./shijia projects check、./shijia projects history、./shijia projects export /目标/归档.shijia.zip、./shijia projects import /来源/归档.shijia.zip /目标/新副本。CLI 的创建、导入和复制操作不会主动切换桌面窗口。Agent 执行跨项目任务时，固定 SHIJIA_HOME 为包含 shijia.json 的绝对路径，再核对项目 ID。会议的 project 字段始终表示外部代码项目，calendar 表示所属日历。

## 备用网页入口

macOS 双击根目录「启动时夹.command」，或在本目录运行 `./shijia serve --open`。默认使用系统 Python 3.9+ 标准库，仅在 127.0.0.1 随机端口提供网页，无需安装 Node、配置 API 或登录。保持终端开启，按 Ctrl+C 停止。命令行在网页关闭时可独立工作。

- 日、周视图可单击空白或按 15 分钟拖选。月视图点空白建会，点日期进入日视图。默认周一开始。按本地时间，同一天内结束。
- 点事件展开侧栏，点铅笔可改名、改时间、改关联项目或归档。归档可从左下角恢复。展开详情后可导入整个文件夹、原地引用大文件、建工作文档、手动添加和验收任务。
- 拖入默认复制，同名不覆盖。目录保留层级，隐藏项跳过。原地引用只在原始资料中创建路径说明，原文件移动后需重新关联。文件整理、改名和更新可直接通过 Finder。改文件名后也请更新引用它的任务来源。
- 使用 ⌘K 查事件、项目、名称、任务和正文。正文仅查 UTF-8 的 md、txt、json、csv、log、srt、vtt，每文件前 2 MiB。另支持 DOCX 纯文字、图片、PDF 和浏览器支持的音视频预览，解码取决于浏览器。录音和图片不会自动转写。
- 左侧按事件当前状态筛选。状态优先级依次为需修改、待验收、进行中、待开始、已通过。无任务显示待整理。进度分子只计已通过。任务能链接到来源文件，正文包含相同时间戳时可定位相关段落。
- 新项目默认只有一本日历，尚无会议。README 截图中的示例数据不随源码分发。

## 会议随手记

在日历单击会议，在右侧「随手记」直接输入文字或粘贴链接。回车换行，点击「添加一条」或按 ⌘ + Enter（也支持 Ctrl + Enter）保存。保存后可以继续输入。每场会议分别保留当前窗口中的输入草稿，退出前请先提交要留存的内容。

最新三条显示在上方，点击「显示更早的随手记」继续查看。每条都能复制，点「查看」可进入文件详情并据此建任务。点击 HTTP 或 HTTPS 链接会在外部浏览器打开。不会自动抓取链接内容。

每条记录独立写入本场会议的 `原始资料/随手记/` 目录，文件名包含记录时间。全文搜索和项目导出包含这些文本文件。输入框外仍支持直接粘贴聊天记录或截图作为附件。

## 重要性（1.1.2）

1. 在会议侧栏或详情页，点击文件、随手记或任务旁的「标记」，选择 1 至 5。等级从低到高依次为灰蓝、绿、蓝、橙、红。点已标的数字可修改或清除。旧资料默认未标记。
2. 添加随手记、手动创建或编辑任务时，也可以直接选等级。上传多个文件后可逐个标记。文件等级和任务等级相互独立。单独调整重要性不需要重新验收。
3. 打开「搜索事件」，点数字筛选匹配会议和条目，可叠加关键词。「已归档事件」也可按等级筛选。一次检查全部会议请使用 [Agent 指南](../AGENTS.md) 中的 `--include-archived`。
4. 文件等级按会议内相对路径存放在 `event.json` 的 `fileImportance` 中，随手记也视作原始资料。手动在 Finder 中改名、移动或用同名文件替换后请复核等级。任务等级保存在 `任务.json`，两者均随项目导入导出。

## 外部 Agent

左下角复制资料库路径后，可告诉 Codex “阅读这份资料库的 AGENTS.md，找出上周一上午九点那场会议，列出未完成需求，暂不开发”。也可选定会议并复制路径或可编辑的工作说明。指令支持仅整理、整理并开发、检查与验收。应用不启动或调用 Agent。跨项目开发需要 Agent 对资料库和项目都有相应的文件访问权限。

```sh
./shijia meetings list --last-week
./shijia meetings list --query 搜索
./shijia meetings create --date 2026-12-21 --start 09:00 --end 10:00 --title 需求评审
./shijia meetings show "$ID"
./shijia meetings update "$ID" --project "$PROJECT"
./shijia files list "$ID"
./shijia files add "$ID" "$FILE"
./shijia files link "$ID" "$VIDEO"
./shijia tasks add "$ID" --by Codex --title 无结果提示 --source "逐字稿.md 09:18" --criteria "空结果显示提示"
./shijia tasks update "$ID" 1 --state doing --by Codex --progress "正在核对交互"
./shijia tasks submit "$ID" 1 --by Codex --result "改动说明" --proof "实际证据"
./shijia tasks list --unfinished
```

变量和编号要替换为实际值。各命令可用 --help 查看选项。任务提交后默认待验收，受托验收后用 tasks update 的 --state done 或 back 和 --opinion 记录结论。建议同时传 --version，值为 meetings show 中的 version。

## 数据和恢复

- 从源码启动且未指定项目时，默认使用仓库下的「资料库」。可用环境变量 SHIJIA_HOME 指定其他位置，网页进程和 CLI 须一致。会议路径创建后保持稳定，event.json 存实际时间和项目。任务.json 存任务和操作记录。外部写入优先用 CLI，以获得锁、校验和原子替换。直接编辑 JSON 不受锁保护。
- 日历每约 2.7 秒检查目录和任务变更，详情页每约 1.8 秒同步。搜索和 CLI 直接读文件。异常事件会在页面提示，不会清空其余数据。编辑冲突时保留当前输入供复制，刷新核对后再提交。没有云端备份，重要资料请另行备份整个资料库及引用原件。
- 操作记录覆盖应用和 CLI 中的主要变更，不记录所有 Finder 操作。界面用于本机个人工作，不提供多用户权限管理。当前没有飞书、微信自动抓取或内置大模型。
- 运行 `python3 -m unittest discover -s tests -v` 做隔离测试。安装有 playwright-core 和 Chrome 的开发环境可另运行 `node tests/flow.cjs`。测试均使用临时目录。
