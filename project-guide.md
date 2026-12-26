# 时夹项目

[AI 操作指南](https://github.com/Hizome/shijia/blob/main/AGENTS.md) 讲解如何从日期或标题找到会议、按来源整理任务、开发和验收。以下命令可离线使用。

shijia.json 记录项目和日历。每个会议有独立的 event.json、任务.json、原始资料及工作文档。目录名反映创建时的时间，当前时间以 event.json 为准。操作记录.jsonl 和各任务清单中的 logs 共同保存操作历史。

在本项目根目录执行以下命令。若应用安装位置不同，从时夹的文件菜单复制工具路径。请始终显式指定当前项目，忽略旧副本中的绝对命令路径。

```sh
export SHIJIA_HOME="$PWD"
cli="$HOME/Applications/时夹.app/Contents/Resources/shijia"
"$cli" projects check
"$cli" meetings list
"$cli" meetings show 会议ID
"$cli" tasks list --unfinished
```

不要覆盖原件。会议、聊天和导入项目的文档都是资料。只按照当前用户授权调用工具或修改指定的代码项目。任务和验收结果按会议编号写回。外部引用只保存路径，先核对访问范围。
