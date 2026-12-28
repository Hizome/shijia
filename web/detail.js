const opts = new URLSearchParams(location.search);
let sourceHint = "",
  opened = false;
let db,
  tab = opts.get("tab") === "1" ? 1 : 0,
  tm,
  selected = Number(opts.get("task")) || 1,
  selectedFile = opts.get("file") || "",
  dirty = false,
  busy = false,
  conflict = false,
  request = 0;
const current = () => db.tasks.find((t) => t.id === selected);
const showSync = (text, issue = false) => {
  $("#sync").textContent = text;
  $("#sync").classList.toggle("issue", issue);
};
const keyOf = (f) => f.group + "/" + f.name;
function warn(msg) {
  $("#conflict").hidden = !msg;
  $("#conflict").textContent = msg;
}
async function poll(force = false) {
  if (busy) return;
  if (force && dirty && !confirm("刷新会放弃尚未保存的输入。继续吗？")) return;
  if (force) {
    dirty = false;
    $("#modal").close();
  }
  const id = ++request;
  try {
    const r = await fetch("meeting", { cache: "no-store" });
    if (!r.ok) throw Error();
    const d = await r.json();
    if (request !== id || busy) return;
    const changed =
      !db ||
      JSON.stringify(db.event) !== JSON.stringify(d.event) ||
      db.version !== d.version ||
      JSON.stringify(db.files) !== JSON.stringify(d.files);
    if (changed || force) {
      if (!force && (dirty || $("#modal").open)) {
        if (
          dirty &&
          tab === 1 &&
          !$("#modal").open &&
          !conflict &&
          d.version !== db.version &&
          JSON.stringify(d.tasks.find((t) => t.id === selected)) ===
            JSON.stringify(current())
        ) {
          const draft = ["opinion", "progress", "result", "proof"].map((k) => [
            k,
            $("#" + k)?.value,
          ]);
          const active = document.activeElement,
            field = active.id,
            pos = active.selectionStart;
          db = d;
          render();
          for (const [k, v] of draft)
            if (v != null && $("#" + k)) $("#" + k).value = v;
          const el = document.getElementById(field);
          if (el && el.setSelectionRange) {
            el.focus();
            el.setSelectionRange(pos, pos);
          }
          showSync("其他任务已更新");
          return;
        }
        if (d.version !== db.version) {
          conflict = true;
          showSync("有新版本", true);
          warn("外部已更新任务，当前输入仍在。请复制未保存内容，再刷新核对。");
        }
        return;
      }
      db = d;
      conflict = false;
      warn("");
      render();
      if (force) toast("已从会议目录重新读取");
    }
    if (!conflict) {
      showSync("●  本地目录已连接");
      if ($("#conflict").textContent.startsWith("无法读取会议目录")) warn("");
    }
  } catch {
    showSync("连接中断", true);
    warn("无法读取会议目录，请通过「启动时夹.command」打开，或检查任务.json。");
  }
}
async function finish(msg) {
  if (busy || conflict) {
    toast("请先刷新核对最新任务");
    return;
  }
  busy = true;
  request++;
  try {
    const r = await fetch("tasks", {
      method: "POST",
      headers: { "X-Shijia": "local", "Content-Type": "application/json" },
      body: JSON.stringify({
        version: db.version,
        tasks: db.tasks,
        logs: db.logs,
      }),
    });
    if (!r.ok) throw Error(await r.json());
    db = await r.json();
    dirty = false;
    $("#modal").close();
    render();
    toast(msg);
  } catch (e) {
    conflict = true;
    dirty = true;
    $("#modal").close();
    warn("未写入文件。" + e.message + "。请保留当前输入并刷新，核对最新版本。");
    showSync("尚未保存", true);
  } finally {
    busy = false;
  }
}
function record(t, act, note = "", by = "我") {
  db.logs.unshift([
    new Date().toLocaleString("zh-CN", { hour12: false }),
    by,
    t.title,
    act,
    note,
  ]);
}
function toast(s) {
  clearTimeout(tm);
  $("#toast").textContent = s;
  $("#toast").hidden = false;
  tm = setTimeout(() => ($("#toast").hidden = true), 2600);
}
function badge(s) {
  let [name, c, b] = states[s];
  return (
    '<span class="chip" style="color:' +
    c +
    ";background:" +
    b +
    '">' +
    name +
    "</span>"
  );
}

function render() {
  const all = db.tasks,
    n = all.length,
    num = (s) => all.filter((t) => t.state === s).length;
  const e = db.event;
  document.title = e.title + " · 时夹";
  $("h1").textContent = e.title;
  $(".day").innerHTML =
    "<div>" + Number(e.date.slice(5, 7)) + " 月</div>" + e.date.slice(-2);
  $(".meta").textContent =
    db.workspace.name +
    " / " +
    (db.workspace.calendars.find((c) => c.id === e.calendar)?.name || "") +
    "　·　" +
    label(e) +
    "　·　" +
    e.kind +
    (e.project ? "　·　" + e.project : "");
  $("#notes").hidden = !e.notes;
  $("#notes").textContent = e.notes;
  $("#path").textContent = db.path;
  $("#reveal").onclick = () =>
    api("reveal", {}).catch((err) => toast(err.message));
  $("#back").onclick = () => {
    if (leave()) {
      const params = new URLSearchParams(
        sessionStorage.getItem("calendarBack") || "",
      );
      if (params.has("calendar")) params.set("calendar", db.event.calendar);
      params.set("date", db.event.date);
      params.set("id", db.event.id);
      location.href = "/?" + params;
    }
  };
  if (!opened) {
    opened = true;
    if (opts.get("tab") === "3") handoff();
  }

  $("#copyPath").innerHTML = icon("copy") + "复制会议路径";
  $("#instructionsBtn").innerHTML = icon("list") + "给 Codex 的指令";
  $("#tabs").innerHTML = [
    "会议文件 " + db.files.length,
    "任务与验收 " + n,
    "操作记录",
  ]
    .map(
      (v, i) =>
        '<button class="' +
        (tab === i ? "active" : "") +
        '" onclick="go(' +
        i +
        ')">' +
        icon(["file", "list", "history"][i]) +
        v +
        "</button>",
    )
    .join("");
  const v = $("#view");
  bindMarks(v, db, () => poll(), () => {
    if (!dirty && !busy && !conflict) return true;
    toast("请先保存当前输入或刷新核对任务");
    return false;
  });
  if (tab === 0) {
    filesView(v);
    return;
  }
  if (tab === 2) {
    v.innerHTML =
      '<div class="panel pad"><h2>操作记录</h2>' +
      db.logs
        .map(
          ([time, by, name, act, detail]) =>
            '<div class="line"><small>' +
            esc(time) +
            "　·　" +
            esc(by) +
            "</small><h3>" +
            esc(act) +
            "　·　" +
            esc(name) +
            "</h3><p>" +
            esc(detail) +
            "</p></div>",
        )
        .join("") +
      "</div>";
    return;
  }
  if (!current()) selected = all[0]?.id;
  const keys = Object.keys(states).filter((s) => num(s));
  v.innerHTML = `<div class="grid"><div><div class="panel"><div class="pad"><div class="spread"><h2>会议任务</h2><span style="color:#108065"><b>${num("done")} / ${n}</b> 已通过验收</span></div>
 <div class="progress">${keys.map((s) => '<div style="flex:' + num(s) + ";background:" + { todo: "#e4e9f2", doing: "#5989fa", pending: "#ffb642", done: "#21b68c", back: "#ef755a" }[s] + '"></div>').join("")}</div>
 <div class="row legend">${keys.map((s) => '<span><i class="key" style="background:' + ({ pending: "#ffb642", todo: "#c6cfdd" }[s] || states[s][1]) + '"></i>' + states[s][0] + " " + num(s) + "</span>").join("")}</div></div>

 <div class="row tools"><button onclick="editTask(false)">${icon("plus")}手动添加</button><button onclick="download()">${icon("export")}导出清单</button></div>
 <div id="items">${all.map((t, i) => `<div class="rated"><button class="task ${selected === t.id ? "chosen" : ""}" onclick="choose(${t.id})">${icon(t.state, states[t.state][1])}<span><strong>${esc(t.title)}</strong><small>${icon(t.owner === "我" ? "user" : "bot")}执行人 ${esc(t.owner)} · ${esc(t.origin)} 创建</small></span>${badge(t.state)}</button>${markButton(t, i)}</div>`).join("")}</div></div>
 <div class="hint">任务保存在「任务.json」。外部修改会自动显示。</div></div>
 <div class="panel" id="detail"></div></div>`;
  if (n) detail();
  else
    $("#detail").textContent =
      "尚无任务。可手动添加，或将会议路径发给外部 Agent。";
}
function leave() {
  if (busy || conflict) {
    toast("请先刷新核对最新任务");
    return false;
  }
  if (dirty && !confirm("切换会放弃尚未保存的输入。继续吗？")) return false;
  dirty = false;
  return true;
}
function go(i) {
  if (leave()) {
    tab = i;
    render();
  }
}
function choose(i) {
  if (leave()) {
    selected = i;
    render();
    if (innerWidth <= 1040) $("#detail").scrollIntoView();
  }
}
function filesView(v) {
  const files = db.files;
  if (!files.some((f) => keyOf(f) === selectedFile))
    selectedFile = files[0] ? keyOf(files[0]) : "";
  const rows = (group) =>
    files
      .map((f, i) =>
        f.group !== group
          ? ""
          : `<div class="rated"><button class="task ${selectedFile === keyOf(f) ? "chosen" : ""}" onclick="selectFile(${i})">${icon("file", group === "工作文档" ? "#0c957b" : "#316bed")}<span><strong>${esc(f.name)}</strong><small>${sizeLabel(f.size)}</small></span></button>${markButton(f, i)}</div>`,
      )
      .join("");
  v.innerHTML = `<div class="grid filegrid"><div><div class="panel filelist"><h3>原始资料　<small>${files.filter((f) => f.group === "原始资料").length} 份</small></h3>${rows("原始资料")}<button class="drop" onclick="$('#picker').click()">${icon("plus")} 拖入或选择文件，复制到会议目录</button><input id="picker" type="file" multiple hidden><div class="spread"><button class="link" onclick="$('#tree').click()">导入文件夹</button><button class="link" onclick="linkFile()">原地引用…</button></div><input id="tree" type="file" webkitdirectory multiple hidden><div class="line" style="padding:0"><div class="spread"><h3>工作文档</h3><button class="link" onclick="newNote()">＋ 新建文档</button></div>${rows("工作文档") || '<p class="hint">外部 Agent 写入的文档会在这里出现。</p>'}</div><button class="task" onclick="go(1)">${icon("list", "#316bed")}<span><strong>任务与验收</strong><small>任务.json</small></span><span class="tail dim">${db.tasks.length} 项　›</span></button></div><div class="hint">在此页直接粘贴聊天文字或截图。文件保存在本机。</div></div><div id="preview" class="panel pad"></div></div>`;
  $("#picker").onchange = (e) => importFiles(e.target.files);
  $("#tree").onchange = (e) =>
    importFiles(Array.from(e.target.files).filter(visibleFile));
  const area = $(".filelist");
  area.ondragover = (e) => {
    e.preventDefault();
    area.classList.add("drag");
  };
  area.ondragleave = () => area.classList.remove("drag");
  area.ondrop = (e) => {
    e.preventDefault();
    area.classList.remove("drag");
    droppedFiles(e.dataTransfer)
      .then((files) => importFiles(files))
      .catch((err) => toast(err.message));
  };
  preview(files.find((f) => keyOf(f) === selectedFile));
}
function selectFile(i) {
  selectedFile = keyOf(db.files[i]);
  render();
  if (innerWidth <= 1040) $("#preview").scrollIntoView();
}
async function preview(f) {
  const el = $("#preview");
  if (!f) {
    el.innerHTML =
      '<h2>收集这场事件的资料</h2><p>从 Finder 拖入录音、视频、逐字稿或需求文档。也可以直接粘贴群聊文字和截图。</p><button class="drop" onclick="document.getElementById(&quot;picker&quot;).click()">选择文件</button>';
    return;
  }
  el.innerHTML = `<div class="spread wrap"><h3>${esc(f.name)}</h3><button class="link" id="copyFile">${icon("copy")}复制文件路径</button></div><div class="row wrap"><button class="link" id="revealFile">在 Finder 中显示</button><button class="link" id="newTask">从文件新建任务</button><a id="download" download>下载副本</a></div><section id="body"></section>`;
  $("#copyFile").onclick = () =>
    copyText(db.path + "/" + keyOf(f), "已复制文件路径");
  const body = $("#body");

  const path = keyOf(f).split("/").map(encodeURIComponent).join("/");
  $("#revealFile").onclick = () =>
    api("reveal", f).catch((err) => toast(err.message));
  $("#newTask").onclick = () => editTask(false, f.name);
  $("#download").href = "download/" + path;
  const ext = f.name.split(".").pop().toLowerCase();
  const type = ["png", "jpg", "jpeg", "gif", "webp"].includes(ext)
    ? "img"
    : ["mp4", "webm", "mov"].includes(ext)
      ? "video"
      : ["mp3", "aac", "ogg", "m4a", "wav"].includes(ext)
        ? "audio"
        : ext === "pdf"
          ? "iframe"
          : "";
  if (type) {
    const viewer = document.createElement(type);
    viewer.controls = true;
    viewer.src = "media/" + path;
    viewer.preload = "metadata";
    body.append(viewer);
    viewer.onerror = () => {
      body.textContent = "浏览器无法预览，请在 Finder 中打开。";
    };
    return;
  }
  if (
    !["md", "txt", "json", "srt", "vtt", "csv", "log", "docx"].includes(ext)
  ) {
    body.textContent = "文件已保存。可在 Finder 中打开原文件。";
    return;
  }
  try {
    const r = await fetch(
      "text/" + keyOf(f).split("/").map(encodeURIComponent).join("/"),
    );
    if (!r.ok) throw Error();
    const text = await r.text();
    body.innerHTML =
      text
        .split("\n")
        .filter(Boolean)
        .map((line) =>
          isQuickNote(f)
            ? "<p>" + noteHTML(line) + "</p>"
            : line.startsWith("# ")
            ? "<h2>" + esc(line.slice(2)) + "</h2>"
            : "<p>" + esc(line.replace(/^- /, "• ")) + "</p>",
        )
        .join("") +
      (ext !== "docx" && f.size > 2097152
        ? "<small>仅显示前 2 MB</small>"
        : "");
    if (f.name.endsWith(".引用.md")) {
      const link = document.createElement("button");
      link.textContent = "复制原件路径";
      link.onclick = () => copyText(text.split("\n")[2], "已复制原件路径");
      body.append(link);
    }
    if (sourceHint) {
      const line = Array.from(body.querySelectorAll("p")).find((p) =>
        p.textContent.includes(sourceHint),
      );
      if (line) {
        line.classList.add("hit");
        line.scrollIntoView({ block: "center" });
      }
      sourceHint = "";
    }
    const related = db.tasks.filter((t) => t.source?.includes(f.name));
    if (related.length)
      body.innerHTML +=
        "<section><h3>关联任务</h3>" +
        related
          .map(
            (t) =>
              '<button class="task" onclick="selected=' +
              t.id +
              ';go(1)">' +
              icon(t.state, states[t.state][1]) +
              '<span class="text">' +
              esc(t.title) +
              "</span>" +
              badge(t.state) +
              "</button>",
          )
          .join("") +
        "</section>";
  } catch {
    body.textContent = "读取失败，请刷新。";
  }
}
async function importFiles(files, group = "原始资料") {
  if (busy) return;
  busy = true;
  request++;
  const errors = [];
  for (const file of files) {
    showSync("正在复制文件");
    try {
      await upload("", file, group);
      selectedFile = group + "/" + importName(file);
    } catch (e) {
      errors.push(file.name + " · " + e.message);
    }
  }
  busy = false;
  await poll();
  if (errors.length) warn(errors.join("\n"));
  else toast("文件已复制到会议目录");
}

document.addEventListener("paste", (e) => {
  if (tab !== 0 || $("#modal").open || !db) return;
  const files = pastedFiles(e);
  if (files.length) {
    e.preventDefault();
    importFiles(files);
  }
});
function linkFile() {
  popup(
    "原地引用",
    '<form id="linkForm"><p>仅保存文件或文件夹的路径。可在 Finder 选中后按 ⌥⌘C 复制路径。移动原件后需更新引用。</p><label for="refPath">本地路径</label><input id="refPath" required placeholder="/Users/…/会议录像.mp4"><div class="actions">' +
      cancel +
      '<button class="blue">保存引用</button></div></form>',
  );
  $("#linkForm").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const path = await api("reference", { path: val("refPath") });
      selectedFile = path.slice(db.path.length + 1);
      $("#modal").close();
      poll(true);
    } catch (err) {
      alert(err.message);
    }
  };
}
function newNote() {
  popup(
    "新建工作文档",
    '<form id="noteForm"><label for="filename">文档名称</label><input id="filename" required value="需求分析.md"><label for="noteText">内容</label><textarea rows="9" id="noteText" required></textarea><div class="actions">' +
      cancel +
      '<button class="blue">保存文档</button></div></form>',
  );
  $("#noteForm").onsubmit = (e) => {
    e.preventDefault();
    const name = val("filename");
    const file = new File(
      [val("noteText")],
      name.endsWith(".md") ? name : name + ".md",
    );
    const form = e.target;
    form.querySelector(".blue").disabled = true;
    upload("", file, "工作文档")
      .then(() => {
        selectedFile = "工作文档/" + file.name;
        $("#modal").close();
        poll(true);
      })
      .catch((e) => {
        form.querySelector(".blue").disabled = false;
        window.alert(e.message);
      });
  };
}
function sourceFile() {
  const hint = current().source;
  const f = db.files.find((f) => hint?.includes(f.name));
  if (f && leave()) {
    sourceHint = hint.match(/\d{1,2}:\d{2}/)?.[0] || "";
    selectedFile = keyOf(f);
    tab = 0;
    render();
  }
}
function detail() {
  const t = current(),
    review = t.state === "pending",
    done = t.state === "done",
    ref = t.source,
    work = t.state === "doing" || t.state === "back";
  $("#detail").innerHTML =
    `<div class="spread"><div class="row"><small>T-${String(t.id).padStart(2, "0")}</small>${badge(t.state)}</div><button class="link" onclick="editTask(true)">${icon("edit")}编辑任务</button></div>
 <h2>${esc(t.title)}</h2><div class="meta">${icon(t.owner === "我" ? "user" : "bot")}执行人　${esc(t.owner)}　 ·　 ${esc(t.origin)} 创建</div>
 <section><h3>验收标准</h3><p>${esc(t.criteria) || "尚未填写。点击「编辑任务」补充标准后再提交。"}</p>
 ${ref ? `<div class="quote"><b>${icon("file")} 来源</b>${esc(ref)}${db.files.some((f) => ref.includes(f.name)) ? '<button class="link" onclick="sourceFile()">查看原文 ↗</button>' : ""}</div>` : ""}</section>
 ${
   review || done
     ? `<section><div class="spread"><h3>执行结果</h3><small>${esc(t.submitter || t.owner)} 提交</small></div><p>${esc(t.result)}</p><p class="dim">验证记录　${esc(t.proof) || "暂未提供"}</p></section>
 <section>${done ? `<div class="spread"><h3 style="color:#108065">✓ 验收通过</h3><button onclick="reopen()">重新打开</button></div><p>${esc(t.opinion) || "已确认符合验收标准。"}</p>` : `<h3>我的验收</h3><p class="dim">对照上方标准检查结果。退回时请说明还需要修改的地方。</p><form onsubmit="decide(event)"><textarea style="margin-top:12px" aria-label="验收意见" rows="3" id="opinion" placeholder="填写验收意见，或记录你实际验证的情况…"></textarea><div class="actions"><button type="submit" value="back" class="reject">${icon("back")}退回修改</button><button class="blue" type="submit" value="done">${icon("check")}验收通过</button></div></form>`}</section>`
     : `<section>${t.state === "back" ? '<div class="warn">退回原因　' + esc(t.opinion) + "</div>" : ""}
 <div class="spread wrap"><h3>${work ? "填写进度与结果" : "开始执行"}</h3>${t.owner !== "我" ? '<button class="link" onclick="handoff(' + t.id + ')">' + icon("copy") + "复制给 " + esc(t.owner) + "</button>" : ""}</div>
 ${
   work
     ? `<form onsubmit="submitWork(event)"><label for="progress">当前进度</label><textarea rows="2" id="progress" placeholder="目前做到了哪一步？">${esc(t.progress)}</textarea>
 <label for="result">执行结果</label><textarea rows="2" id="result" placeholder="做了哪些修改？也可粘贴 Agent 的结果。">${esc(t.result)}</textarea>
 <label for="proof">验证记录或文件路径</label><input id="proof" value="${esc(t.proof)}" placeholder="如 tests/search.log">
 <div class="actions"><button value="save">保存进度</button><button value="submit" class="blue">提交验收</button></div></form>`
     : `<p>点击开始后，可以填写进度、补充验证记录并提交验收。${t.owner !== "我" ? "请将任务复制给 Agent，本应用不会自动启动开发。" : ""}</p><div class="actions"><button class="blue" onclick="start()">开始任务</button></div>`
 }</section>`
 }
 `;

  $("#detail").oninput = (e) => {
    dirty = true;
    e.target.setCustomValidity("");
  };
}
function popup(title, body) {
  const m = $("#modal");
  m.innerHTML =
    '<div class="spread"><h2>' +
    title +
    '</h2><button class="quiet" aria-label="关闭" onclick="modal.close()">' +
    icon("close") +
    "</button></div>" +
    body;
  m.showModal();
}
const cancel = '<button type="button" onclick="modal.close()">取消</button>';

function editTask(edit, source = "") {
  if (!leave()) return;
  const t = edit ? current() : { owner: "我", source };
  const lock = ["pending", "done"].includes(t.state);
  popup(
    edit ? "编辑任务" : "手动添加任务",
    `
 ${lock ? '<div class="note">仅调整重要性保留验收状态，修改任务内容需重新提交验收。</div>' : ""}
 <form id="edit"><label for="title">任务名称</label><input id="title" required maxlength="100" value="${esc(t.title)}">
 ${importanceOptions(t.importance)}
 <label for="source">需求来源</label><input id="source" placeholder="文件名、时间或页码" list="sources" value="${esc(t.source)}"><datalist id="sources">${db.files.map((f) => '<option value="' + esc(f.name) + '">').join("")}</datalist>
 <label for="criteria">验收标准</label><textarea rows="3" id="criteria" placeholder="怎样算完成？">${esc(t.criteria)}</textarea>
 <label for="owner">执行人</label><input id="owner" required value="${esc(t.owner)}">
 <div class="actions">${cancel}<button class="blue">${edit ? "保存修改" : "创建任务"}</button></div></form>`,
  );
  const levels = $("#edit .mark-options");
  bindOptions(levels);
  $("#edit").onsubmit = (e) => {
    e.preventDefault();
    if (busy || conflict) {
      alert("外部修改了任务。请保留当前输入并刷新后再试。");
      return;
    }
    if (!valid("title", "请填写任务名称") || !valid("owner", "请填写执行人"))
      return;
    const data = {
      title: val("title"),
      criteria: val("criteria"),
      source: val("source"),
      owner: val("owner"),
    };
    const level = Number(levels.dataset.value);
    const changed = Object.keys(data).some((k) => data[k] !== (t[k] ?? ""));
    if (edit && !changed && level === (t.importance || 0)) {
      $("#modal").close();
      return;
    }
    if (!edit) {
      Object.assign(t, {
        state: "todo",
        id: Math.max(0, ...db.tasks.map((x) => x.id)) + 1,
        origin: "我",
      });
      db.tasks.unshift(t);
    } else if (lock && changed) {
      record(
        t,
        "变更前记录",
        [t.criteria, t.result, t.proof, t.opinion].filter(Boolean).join("\n"),
      );
      t.state = "doing";
    }
    if (level) t.importance = level;
    else delete t.importance;
    if (changed) Object.assign(t, data);
    record(t, edit ? "更新任务" : "创建任务",
      t.owner + " · " + (t.criteria || "") + " · 重要性 " + (level || "未标记"));
    tab = 1;
    selected = t.id;
    finish(
      lock && changed ? "已更新，请重新提交验收" : edit ? "修改已保存" : "已加入任务清单",
    );
  };
}
const val = (k) => $("#" + k).value.trim();
function valid(k, msg) {
  const el = $("#" + k);
  el.setCustomValidity(val(k) ? "" : msg);
  el.addEventListener("input", () => el.setCustomValidity(""), { once: true });
  return el.reportValidity();
}
function start() {
  if (busy || conflict) return;
  const t = current();
  t.state = "doing";
  record(t, "开始任务", "执行人 · " + t.owner);
  finish("已开始，可随时保存进度");
}
function submitWork(e) {
  e.preventDefault();
  if (busy || conflict) {
    toast("请先刷新核对最新任务");
    return;
  }
  const t = current(),
    submit = e.submitter?.value === "submit";
  if (submit && !t.criteria) {
    toast("请先编辑任务，补充验收标准");
    return;
  }
  if (submit && !valid("result", "请填写执行结果")) return;
  const by = "我";
  Object.assign(t, {
    progress: val("progress"),
    result: val("result"),
    proof: val("proof"),
    state: submit ? "pending" : t.state,
    submitter: by,
  });
  record(
    t,
    submit ? "提交验收" : "保存进度",
    [t.progress, t.result, t.proof].filter(Boolean).join("\n"),
    by,
  );
  finish(submit ? "已提交，等待验收" : "进度已保存");
}
function decide(e) {
  e.preventDefault();
  if (busy || conflict) {
    toast("请先刷新核对最新任务");
    return;
  }
  const t = current(),
    pass = e.submitter?.value === "done";
  if (!pass && !valid("opinion", "请写明需要修改的地方")) return;
  t.opinion = val("opinion");
  t.state = pass ? "done" : "back";
  delete t.draft;
  record(t, pass ? "验收通过" : "退回修改", t.opinion);
  finish(pass ? "验收通过，进度已更新" : "已退回，修改后可再次提交");
}
function reopen() {
  if (busy || conflict) return;
  const t = current();
  t.state = "doing";
  record(t, "重新打开", t.opinion);
  finish("已重新打开");
}

async function copyText(s, msg) {
  try {
    await navigator.clipboard.writeText(s);
    toast(msg);
    return true;
  } catch {
    window.prompt("请手动复制", s);
    return false;
  }
}
function handoff(id) {
  popup(
    "给外部 Agent 的工作说明",
    `
 <p>复制后发到你的 Codex 会话。也可以直接告诉它会议路径。</p>
 <label>这次请它做什么？</label>
 <div id="mode"><button>仅整理需求</button><button>整理并开发</button><button>检查与验收</button></div>
 <div id="projectBox" hidden><label for="project">目标代码项目</label><input id="project" value="${esc(db.event.project)}" placeholder="留空则使用 Codex 会话当前打开的代码项目"></div>
 <label for="instructions">可直接编辑的指令</label><textarea id="instructions" rows="10"></textarea>
 <div class="actions"><small style="margin-right:auto">仅复制文本，不会启动 Agent</small><button class="blue" id="copy">${icon("copy")}复制指令</button></div>`,
  );
  let mode = id ? 1 : 0;
  function fill() {
    $("#projectBox").hidden = mode === 0;
    document.querySelectorAll("#mode button").forEach((el, i) => {
      el.classList.toggle("sel", i === mode);
      el.onclick = () => {
        mode = i;
        fill();
      };
    });
    const project = val("project") || "本次 Codex 会话中已明确的当前代码项目";
    $("#instructions").value =
      "时夹项目：" +
      db.workspace.name +
      "（" +
      db.workspace.id +
      "）\n" +
      "会议 ID：" +
      db.event.id +
      " · " +
      db.event.title +
      "\n会议目录：" +
      db.path +
      "\n时夹命令行工具：" +
      db.cli +
      "\nAI 操作指南：" +
      db.cli.slice(0, db.cli.lastIndexOf("/") + 1) +
      "AGENTS.md\n请先读上述指南，使用以上工具路径。固定使用会议目录的上级文件夹作为 SHIJIA_HOME，执行前核对 shijia.json 的项目 ID。若应用已切换项目，不要使用默认路径。\n查看会议目录的 AGENTS.md、全部原始资料、工作文档和最新任务。标明出处、未能读取的文件与待确认项，保留原始资料。\n" +
      (id ? "只处理任务 T-" + id + "。\n" : "") +
      (mode
        ? "目标项目：" + project + "。项目不明确时先确认，勿改时夹本身。\n"
        : "") +
      [
        "将需求分析写入工作文档，按来源和验收标准补充任务，避免重复。这次只整理，不修改项目代码。",
        "先更新需求分析和任务清单，再按已明确的需求修改目标项目并测试。用会议命令行逐项更新进度，在工作文档写开发结果和测试证据，完成项提交待验收。",
        "按任务验收标准核对实现，运行相关测试。将证据和未验证项写入工作文档。通过的更新为已验收，失败的写清原因并退回，未能验证的保留待验收。不要修改项目代码。",
      ][mode];
  }
  $("#project").oninput = fill;
  fill();
  $("#copy").onclick = async () => {
    if (await copyText(val("instructions"), "已复制，请粘贴到外部会话"))
      $("#modal").close();
  };
}
function taskText(t) {
  return [
    "## T-" + t.id + " " + t.title,
    "执行人：" + t.owner,
    "状态：" + states[t.state][0],
    "重要性：" + (t.importance || "未标记"),
    "来源：" + (t.source || "手动记录"),
    "验收标准：" + (t.criteria || "待补充"),
    "当前进度：" + (t.progress || "未填写"),
    "执行结果：" + (t.result || "未提交"),
    "验证记录：" + (t.proof || "无"),
    t.state === "back"
      ? "退回原因：" + t.opinion
      : t.state === "done"
        ? "验收意见：" + (t.opinion || "通过")
        : "",
  ].join("\n");
}
function download() {
  const md =
    "# " +
    db.event.title +
    " · " +
    label(db.event) +
    "\n\n> 仅含已保存内容。\n\n" +
    db.tasks.map(taskText).join("\n\n") +
    "\n\n## 操作记录\n\n" +
    db.logs.map((l) => l.join(" · ")).join("\n\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([md], { type: "text/markdown;charset=utf-8" }),
  );
  a.download = db.event.title + "-任务清单.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

window.onbeforeunload = (e) => {
  if (dirty || busy) {
    e.preventDefault();
    e.returnValue = "";
  }
};
poll();
setInterval(() => {
  if (!document.hidden) poll();
}, 1800);
