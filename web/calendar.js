const params = new URLSearchParams(location.search);
let focusDate = parse(params.get("date") || ymd(new Date()));
if (isNaN(focusDate)) focusDate = new Date();
let mode = ["day", "week", "month"].includes(params.get("mode"))
  ? params.get("mode")
  : "week";
let miniMonth = new Date(focusDate),
  selected = params.get("id") || "",
  detail,
  events = [],
  signature,
  library,
  filter = "",
  scrollHour = 7.6,
  drag,
  timer,
  loader = 0,
  polling = false,
  importing = false;
const dialog = $("#dialog"),
  calendar = $("#calendar"),
  side = $("#side"),
  inspector = $("#inspector");
let workspace = {
  name: "时夹项目",
  calendars: [{ id: "main", name: "默认日历" }],
};
let calendarId = params.get("calendar") || "";
const calendarName = (id) =>
  workspace.calendars.find((c) => c.id === id)?.name || "默认日历";
function chooseCalendar(id) {
  calendarId = id;
  filter = "";
  draw();
}
function renderProject() {
  if (calendarId && !workspace.calendars.some((c) => c.id === calendarId))
    calendarId = "";
  $("#projectName").textContent = workspace.name;
  $("#allEvents").textContent = "事件 " + events.length;
  document.title = workspace.name + " · 时夹";
  $("#calendars").innerHTML = [
    { id: "", name: "全部日历" },
    ...workspace.calendars,
  ]
    .map(
      (c, i) =>
        `<div class="between"><button class="calPick ${c.id === calendarId ? "active" : ""}" onclick="chooseCalendar('${c.id}')"><i style="background:${["#70829d", "#4077f0", "#18a881", "#ac74de", "#eb8b38"][i % 5]}" class="dot"></i><span>${esc(c.name)}</span><small class="tail">${events.filter((e) => !c.id || e.calendar === c.id).length}</small></button>${c.id ? `<button aria-label="重命名${esc(c.name)}" onclick="calendarForm(${i - 1})">${icon("edit")}</button>` : ""}</div>`,
    )
    .join("");
}
function calendarForm(i) {
  const item = workspace.calendars[i];
  modal(
    item ? "重命名日历" : "新增日历",
    `<form id="calendarForm"><label>日历名称<input name="name" required autofocus maxlength="64" value="${esc(item?.name || "")}" placeholder="例如：产品研发、客户反馈"></label><div class="row actions"><button class="primary">保存日历</button></div></form>`,
  );
  $("#calendarForm").onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      const c = await api("/project/calendar", {
        name: ev.target.elements.name.value,
        id: item?.id,
      });
      dialog.close();
      if (!item) {
        calendarId = c.id;
        filter = "";
      }
      await reload(true);
    } catch (err) {
      failed(err);
    }
  };
}
async function activity() {
  modal(
    "项目操作记录",
    '<p class="sub">事件、资料、任务及各日历的变更</p><div id="journal">读取中…</div>',
  );
  const el = $("#journal");
  try {
    const rows = await api("/project/history");
    el.innerHTML =
      rows
        .map(
          (r) =>
            `<div><small>${esc(r.time)} · ${esc(r.by)}</small><h3>${esc(r.action)}</h3><p>${esc(r.detail)}</p></div>`,
        )
        .join("") || "暂无操作记录";
  } catch (err) {
    el.textContent = err.message;
  }
}
$("#workspace").onclick = () => {
  const native = window.webkit?.messageHandlers?.projects;
  if (native) native.postMessage("menu");
  else
    modal(
      "项目信息",
      `<p style="overflow-wrap:anywhere">${esc(library)}</p><p>在时夹桌面版的「项目」菜单中新建、打开、保存和导入项目。</p>`,
    );
};
const tones = {
  empty: ["#8c72dd", "#f0ebff", "#563f96"],
  todo: ["#5c85f5", "#e7efff", "#224eae"],
  doing: ["#2195cd", "#ddf3ff", "#115c85"],
  pending: ["#efab33", "#fff2d6", "#92590c"],
  back: ["#e86758", "#ffebe7", "#ab3e30"],
  done: ["#1eb18c", "#def7ee", "#146f55"],
};
const colors = (s) =>
  "--color:" +
  tones[s][0] +
  ";--fill:" +
  tones[s][1] +
  ";--tone:" +
  tones[s][2];
const add = (d, n) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const shiftMonth = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1, 12);
const weekStart = (d) => add(d, -weekDay(d));
const sequence = (d, n) => Array.from({ length: n }, (_, i) => add(d, i));
const dates = () =>
  mode === "day"
    ? [focusDate]
    : mode === "month"
      ? sequence(weekStart(shiftMonth(focusDate, 0)), 42)
      : sequence(weekStart(focusDate), 7);
const shown = (list, date) => list.filter((e) => e.date === date);
const hh = () =>
  parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--hh"),
  );
const badge = (s) =>
  '<span class="badge" style="' + colors(s) + '">' + formats[s] + "</span>";
function toast(s) {
  clearTimeout(timer);
  $("#toast").textContent = s;
  $("#toast").hidden = false;
  timer = setTimeout(() => ($("#toast").hidden = true), 3200);
}
function warn(s) {
  $("#message").textContent = s;
  $("#message").hidden = !s;
}
async function copy(s, label = "路径") {
  try {
    await navigator.clipboard.writeText(s);
    toast(label + "已复制");
  } catch {
    prompt("复制" + label, s);
  }
}
function remember() {
  const u = new URLSearchParams({ date: ymd(focusDate), mode });
  if (calendarId) u.set("calendar", calendarId);
  if (selected) u.set("id", selected);
  history.replaceState(null, "", "/?" + u);
}
function navigate(d, m = mode) {
  focusDate = d;
  mode = m;
  miniMonth = d;
  selected = "";
  detail = null;
  drag = null;
  if (innerWidth <= 990) side.hidden = true;
  draw(true);
}
function step(n) {
  navigate(
    mode === "month"
      ? shiftMonth(focusDate, n)
      : add(focusDate, n * (mode === "day" ? 1 : 7)),
  );
}
function openDetail(tab = 0, file = "", task = "") {
  if (!selected) return;
  sessionStorage.setItem("calendarBack", location.search);
  location.href =
    eventPath(selected) + "?" + new URLSearchParams({ tab, file, task });
}
function mini() {
  $("#miniTitle").textContent =
    miniMonth.getFullYear() + " 年 " + (miniMonth.getMonth() + 1) + " 月";
  const days = dates().map(ymd),
    marks = new Set(
      events
        .filter((e) => !calendarId || e.calendar === calendarId)
        .map((e) => e.date),
    );
  $("#mini").innerHTML =
    weekdays.map((w) => "<small>" + w + "</small>").join("") +
    sequence(weekStart(shiftMonth(miniMonth, 0)), 42)
      .map((d) => {
        const k = ymd(d);
        return `<button class="${d.getMonth() !== miniMonth.getMonth() ? "muted " : ""}${mode !== "month" && days.includes(k) ? "range " : ""}${k === ymd(focusDate) ? "picked " : ""}${marks.has(k) ? "marked " : ""}${k === ymd(new Date()) ? "now" : ""}" aria-label="${k}" onclick="navigate(parse('${k}'))">${d.getDate()}</button>`;
      })
      .join("");
}
function draw(resetScroll = false) {
  remember();
  const days = dates(),
    keys = days.map(ymd);
  renderProject();
  const range = events.filter(
    (e) => keys.includes(e.date) && (!calendarId || calendarId === e.calendar),
  );
  const list = filter ? range.filter((e) => e.status === filter) : range;
  const selectedItem = list.find((e) => e.id === selected);
  if (!selectedItem) {
    selected = "";
    detail = null;
    inspector.hidden = true;
    remember();
  }
  $("#period").textContent =
    focusDate.getFullYear() +
    " 年 " +
    (focusDate.getMonth() + 1) +
    " 月" +
    (mode === "day" ? " " + focusDate.getDate() + " 日" : "");
  document
    .querySelectorAll("[data-mode]")
    .forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  mini();
  $("#filters").innerHTML = Object.keys(tones)
    .map(
      (s) =>
        `<button style="${colors(s)}" class="${filter === s ? "active" : ""}" onclick="filter=filter==='${s}'?'':'${s}';draw()"><i class="dot"></i>${formats[s]}<span class="tail">${range.filter((e) => e.status === s).length}</span></button>`,
    )
    .join("");
  const sum = (k) => list.reduce((v, e) => v + k(e), 0);
  $("#stats").innerHTML =
    `<b>${list.length}</b> 个事件　<b>${sum((e) => e.fileCount)}</b> 个文件<br>通过验收　${sum((e) => e.counts.done)} / ${sum((e) => e.total)} 项任务`;
  const top = calendar.scrollTop,
    left = calendar.scrollLeft;
  if (mode === "month") monthView(days, list);
  else timeline(days, list);
  for (const el of calendar.querySelectorAll("[data-id]")) {
    const id = el.dataset.id;
    el.onclick = (e) => {
      e.stopPropagation();
      select(id);
    };
    el.ondblclick = () => {
      selected = id;
      openDetail();
    };
    dropOn(el, id);
  }
  calendar.scrollTop = resetScroll
    ? mode === "month"
      ? 0
      : scrollHour * hh()
    : top;
  calendar.scrollLeft = resetScroll ? 0 : left;
  clockLine();
}
function monthView(days, list) {
  calendar.innerHTML =
    '<div class="month">' +
    weekdays.map((w) => "<span>周" + w + "</span>").join("") +
    days
      .map((d) => {
        const key = ymd(d),
          items = shown(list, key);
        return `<div class="monthday ${weekDay(d) > 4 ? "weekend" : ""} ${key === ymd(new Date()) ? "now" : ""}" onclick="edit(null,'${key}')"><button class="${d.getMonth() === focusDate.getMonth() ? "" : "muted"}" onclick="event.stopPropagation();navigate(parse('${key}'),'day')">${d.getDate()}</button>${items
          .slice(0, 3)
          .map(
            (e) =>
              `<button data-id="${e.id}" class="entry" style="${colors(e.status)}">${e.start} ${esc(e.title)}</button>`,
          )
          .join(
            "",
          )}${items.length > 3 ? `<button onclick="event.stopPropagation();navigate(parse('${key}'),'day')">另 ${items.length - 3} 项</button>` : ""}</div>`;
      })
      .join("") +
    "</div>";
}
// Assign lanes within each overlapping cluster. Touching endpoints can reuse a lane.
function blocks(items) {
  const groups = [];
  for (const event of items) {
    const start = mins(event.start),
      end = mins(event.end);
    let g = groups.at(-1);
    if (!g || start >= g.until) {
      g = { until: end, lanes: [], rows: [] };
      groups.push(g);
    }
    let lane = g.lanes.findIndex((v) => v <= start);
    if (lane === -1) lane = g.lanes.length;
    g.lanes[lane] = end;
    g.until = Math.max(g.until, end);
    g.rows.push({ event, lane, start, end });
  }
  return groups
    .map((g) =>
      g.rows
        .map(({ event: e, lane, start, end }) => {
          const w = 100 / g.lanes.length,
            h = ((end - start) * hh()) / 60;
          return `<button class="event ${h < 32 ? "short" : ""} ${selected === e.id ? "chosen" : ""}" title="${esc(e.title)} · ${e.start} – ${e.end} · ${formats[e.status]}" data-id="${e.id}" style="${colors(e.status)};top:${(start / 60) * hh()}px;height:${h - 2}px;left:calc(${w * lane}% + 2px);width:calc(${w}% - 4px)"><b>${esc(e.title)}</b>${h >= 66 ? "<span>" + e.start + " – " + e.end + "</span>" : ""}${h >= 44 ? `<span>${icon("file")} ${e.fileCount}　${icon("done")} ${e.counts.done}/${e.total}</span>` : ""}</button>`;
        })
        .join(""),
    )
    .join("");
}
function timeline(days, list) {
  const now = ymd(new Date());
  calendar.innerHTML = `<div class="timeline" style="--cols:${days.length}"><span class="zone">本地时间</span>${days.map((d) => `<button class="topday ${ymd(d) === now ? "now" : ""}" onclick="navigate(parse('${ymd(d)}'),'day')">周${weekdays[weekDay(d)]}<b>${d.getDate()}</b></button>`).join("")}
 <div class="axis">${Array.from({ length: 23 }, (_, i) => `<span style="top:${(i + 1) * hh()}px">${pad(i + 1)}:00</span>`).join("")}</div>
 ${days.map((d) => `<div class="col ${weekDay(d) > 4 ? "weekend" : ""} ${ymd(d) === now ? "now" : ""}" data-date="${ymd(d)}">${blocks(shown(list, ymd(d)))}</div>`).join("")}</div>`;
  for (const el of calendar.querySelectorAll(".col")) {
    const minute = (y) =>
      Math.max(
        0,
        Math.min(1440, ((y - el.getBoundingClientRect().top) * 60) / hh()),
      );
    function update(y) {
      const start = drag.start;
      const target = Math.round(minute(y) / 15) * 15;
      const same = Math.abs(y - drag.y) < 5;
      drag.a = same ? start : Math.min(start, target);
      drag.b = Math.min(
        1439,
        same
          ? start + 60
          : Math.max(start + 15, target, start > target ? start : 0),
      );
      if (!same && target < start) drag.b = start;
      const ghost = $(".ghost");
      ghost.style.top = (drag.a * hh()) / 60 + "px";
      ghost.style.height = ((drag.b - drag.a) * hh()) / 60 + "px";
      ghost.textContent = fmt(drag.a) + " – " + fmt(drag.b);
    }
    el.onpointerdown = (e) => {
      if (e.target !== el || e.button !== 0 || drag) return;
      el.setPointerCapture(e.pointerId);
      drag = {
        start: Math.min(1425, Math.floor(minute(e.clientY) / 15) * 15),
        y: e.clientY,
        id: e.pointerId,
      };
      el.insertAdjacentHTML("beforeend", '<div class="ghost"></div>');
      update(e.clientY);
    };
    el.onpointermove = (e) => {
      if (drag?.id === e.pointerId) update(e.clientY);
    };
    el.onpointerup = (e) => {
      if (drag?.id !== e.pointerId) return;
      update(e.clientY);
      const { a, b } = drag;
      cancelDrag();
      edit(null, el.dataset.date, a, b);
    };
    el.onpointercancel = cancelDrag;
  }
}
function cancelDrag() {
  drag = null;
  $(".ghost")?.remove();
}
function clockLine() {
  const el = $(".col.now"),
    t = new Date();
  if (!el) return;
  if (!$("#clock"))
    el.insertAdjacentHTML("beforeend", '<div id="clock"></div>');
  $("#clock").style.top = (t.getHours() + t.getMinutes() / 60) * hh() + "px";
}
function modal(title, body) {
  dialog.innerHTML = `<div class="between"><h2>${title}</h2><button aria-label="关闭" onclick="dialog.close()">${icon("close")}</button></div>${body}<div class="warn" hidden></div>`;
  if (!dialog.open) dialog.showModal();
}
function failed(err) {
  const box = dialog.querySelector(".warn");
  box.hidden = false;
  box.textContent = err.message;
}
function edit(e = null, date = ymd(focusDate), a = 540, b = 600) {
  const kinds = ["会议", "微信群", "飞书群", "其他"];
  const data = e || { date, start: fmt(a), end: fmt(b), kind: "会议" };
  if (!kinds.includes(data.kind)) kinds.push(data.kind);
  modal(
    e ? "编辑事件" : "新建事件",
    `<form id="edit">
 <label>事件名称<input name="title" required maxlength="160" placeholder="会议主题或群聊需求" value="${esc(data.title)}" autofocus></label>
 <div class="row"><label>日期<input type="date" name="date" value="${data.date}" required></label><label>类型<select name="kind">${kinds.map((k) => "<option " + (data.kind === k ? "selected" : "") + ">" + esc(k) + "</option>").join("")}</select></label></div>
 <div class="row"><label>开始时间<input type="time" required name="start" value="${data.start}"></label><label>结束时间<input type="time" required name="end" value="${data.end}"></label></div>
 <label>所属日历<select name="calendar">${workspace.calendars.map((c) => `<option value="${c.id}" ${c.id === (data.calendar || calendarId || "main") ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
 <label>关联代码项目<input name="project" placeholder="可选，填写本地项目路径" value="${esc(data.project)}"></label>
 <label>备注<textarea rows="2" name="notes" placeholder="可选，粘贴讨论摘要或原文链接">${esc(data.notes)}</textarea></label>
 <div class="row actions">${e ? '<button type="button" id="hide" style="margin-right:auto">归档事件</button>' : ""}<button type="button" onclick="dialog.close()">取消</button><button class="primary">${e ? "保存修改" : "创建事件"}</button></div></form>`,
  );
  if (e)
    $("#hide").onclick = async () => {
      if (!confirm("将事件从日历中归档？文件会保留，可随时恢复。")) return;
      try {
        await api(eventPath(e.id) + "event", {
          archived: true,
          revision: e.revision,
        });
        dialog.close();
        selected = "";
        await reload(true);
      } catch (err) {
        failed(err);
      }
    };
  $("#edit").onsubmit = async (ev) => {
    ev.preventDefault();
    const form = ev.target,
      fields = Object.fromEntries(new FormData(form));
    form.querySelector(".primary").disabled = true;
    try {
      const saved = await api(e ? eventPath(e.id) + "event" : "/events", {
        ...fields,
        revision: e?.revision,
      });
      dialog.close();
      filter = "";
      focusDate = parse(saved.date);
      miniMonth = focusDate;
      if (calendarId) calendarId = saved.calendar;
      selected = saved.id;
      await reload(true);
      frameEvent(saved);
      toast(e ? "事件已更新，目录路径保持不变" : "事件已创建，可拖入资料");
    } catch (err) {
      failed(err);
    } finally {
      form.querySelector(".primary").disabled = false;
    }
  };
}
function frameEvent(e) {
  if (mode !== "month") {
    const y = (mins(e.start) * hh()) / 60;
    if (
      y < calendar.scrollTop ||
      y + 180 > calendar.scrollTop + calendar.clientHeight
    )
      calendar.scrollTop = Math.max(0, y - hh());
  }
  const b = calendar.querySelector('[data-id="' + e.id + '"]');
  if (b) {
    const r = b.getBoundingClientRect(),
      c = calendar.getBoundingClientRect();
    if (r.left < c.left + 48 || r.right > c.right)
      calendar.scrollLeft += r.left - c.left - 65;
  }
}
const savingNotes = new Set();
function setupNotes(d, notes, visibleCount) {
  const id = d.event.id;
  const key = "quickNote:" + d.workspace.id + ":" + id;
  const form = $("#noteForm");
  const input = $("#quickNote");
  const button = $("#addNote");
  const levelKey = key + ":importance";
  const level = Number(sessionStorage.getItem(levelKey)) || 0;
  input.insertAdjacentHTML("afterend", importanceOptions(level));
  const options = form.querySelector(".mark-options");
  bindOptions(options, (value) => sessionStorage.setItem(levelKey, value));
  const sync = () => {
    input.readOnly = savingNotes.has(key);
    for (const b of options.querySelectorAll("button")) b.disabled = input.readOnly;
    button.disabled = input.readOnly || !input.value.trim();
  };
  input.value = sessionStorage.getItem(key) || "";
  sync();
  input.oninput = () => {
    sync();
    if (input.value) sessionStorage.setItem(key, input.value);
    else sessionStorage.removeItem(key);
  };
  input.onkeydown = (ev) => {
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && !ev.isComposing) {
      ev.preventDefault();
      form.requestSubmit();
    }
  };
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (savingNotes.has(key) || !input.value.trim()) return;
    savingNotes.add(key);
    sync();
    let saved = false;
    try {
      const now = new Date();
      const time = now.toTimeString().slice(0, 8).replaceAll(":", "");
      const ms = String(now.getMilliseconds()).padStart(3, "0");
      const name = `${ymd(now)}_${time}_${ms}_${crypto.randomUUID().slice(0, 8)}.txt`;
      const file = new File([input.value], name, { type: "text/plain" });
      file.entryPath = "随手记/" + name;
      await upload(eventPath(id), file, "原始资料", Number(options.dataset.value));
      sessionStorage.removeItem(levelKey);
      sessionStorage.removeItem(key);
      saved = true;
    } catch (err) {
      toast("未能添加，已保留输入 · " + err.message);
    } finally {
      savingNotes.delete(key);
    }
    if (selected !== id) return;
    if (saved) input.value = "";
    if (!form.isConnected) await select(id);
    else if (saved) await select(id, true);
    if (selected === id) {
      sync();
      $("#quickNote")?.focus({ preventScroll: true });
    }
  };

  const list = $("#noteList");
  const more = $("#moreNotes");
  let shown = 0;
  const showMore = () => {
    for (const f of notes.slice(shown, shown + 3)) {
      const row = document.createElement("article");
      const [date, time] = f.name.split("/")[1].split("_");
      row.innerHTML = `<div class="between"><small>${date.slice(5)} ${time.slice(0, 2)}:${time.slice(2, 4)}</small>
        <div>${markButton(f, d.files.indexOf(f))}<button type="button" aria-label="复制随手记" disabled>${icon("copy")}</button><button type="button">查看</button></div></div><p>读取中…</p>`;
      const [copyNote, view] = row.querySelectorAll("button:not(.mark)");
      const body = row.querySelector("p");
      view.onclick = () => openDetail(0, f.group + "/" + f.name);
      list.append(row);
      const path = [f.group, ...f.name.split("/")].map(encodeURIComponent).join("/");
      fetch(eventPath(id) + "text/" + path)
        .then((r) => {
          if (!r.ok) throw Error();
          return r.text();
        })
        .then((text) => {
          body.innerHTML = noteHTML(text);
          copyNote.disabled = false;
          copyNote.onclick = () => copy(text, "随手记");
        })
        .catch(() => { body.textContent = "读取失败，请刷新后重试"; });
      shown++;
    }
    more.hidden = shown >= notes.length;
    more.textContent = "显示更早的随手记（" + (notes.length - shown) + "）";
  };
  more.onclick = showMore;
  do {
    showMore();
  } while (shown < visibleCount && shown < notes.length);
}
async function select(id, quiet = false) {
  selected = id;
  remember();
  const request = ++loader;
  document
    .querySelectorAll("[data-id]")
    .forEach((b) => b.classList.toggle("chosen", b.dataset.id === id));
  if (!id) {
    inspector.hidden = true;
    detail = null;
    return;
  }
  if (detail?.event.id !== id) {
    inspector.hidden = true;
    detail = null;
  }
  try {
    const d = await api(eventPath(id) + "meeting");
    if (request !== loader || id !== selected) return;
    if (
      quiet &&
      detail &&
      detail.event.id === id &&
      detail.version === d.version &&
      detail.event.revision === d.event.revision &&
      JSON.stringify(detail.files) === JSON.stringify(d.files)
    )
      return;
    const active = detail?.event.id === id && document.activeElement === $("#quickNote")
      ? document.activeElement : null;
    const visibleCount = detail?.event.id === id ? $("#noteList")?.childElementCount : 0;
    detail = d;
    const notes = d.files.filter(isQuickNote).sort((a, b) => b.name.localeCompare(a.name));
    const files = d.files.filter((f) => !isQuickNote(f));
    const e = d.event,
      status = events.find((i) => i.id === id)?.status || "empty";
    const offset = quiet ? inspector.scrollTop : 0;
    inspector.hidden = false;
    inspector.innerHTML = `<div class="between">${badge(status)}<div><button id="editEvent" aria-label="编辑事件">${icon("edit")}</button><button onclick="openDetail()">展开详情 ↗</button><button aria-label="收起" onclick="select('')">${icon("close")}</button></div></div>
 <h2>${esc(e.title)}</h2><div class="sub">${label(e)}</div><div class="sub">${esc(calendarName(e.calendar))} · ${esc(e.kind)} ${e.project ? " · " + esc(e.project) : ""}</div>${e.notes ? '<p style="white-space:pre-wrap;margin-top:8px">' + esc(e.notes) + "</p>" : ""}
 <div class="divider"></div>
 <h3><label for="quickNote">随手记</label>　<small>${notes.length} 条</small></h3>
 <form id="noteForm">
   <textarea id="quickNote" rows="2" placeholder="输入文字或粘贴飞书链接…"></textarea>
   <div class="between"><small>${navigator.platform.includes("Mac") ? "⌘" : "Ctrl"} + Enter 添加</small>
   <button id="addNote" class="primary" type="submit" disabled>${icon("plus")}添加一条</button></div>
 </form>
 <div id="noteList"></div><button id="moreNotes" hidden></button>
 <h3>会议文件　<small>${files.length} 份</small></h3>
 ${files.map((f, i) => `<div class="rated"><button class="pick" data-file="${i}">${icon("file", f.group === "原始资料" ? "#4079ed" : "#0c957b")}${esc(f.name)}<span class="tail">${sizeLabel(f.size)}</span></button>${markButton(f, d.files.indexOf(f))}</div>`).join("")}
 <button class="drop" onclick="$('#picker').click()">＋ 选择或拖入资料<br>也可直接粘贴截图和文字</button><input id="picker" hidden multiple type="file">
 <div class="between"><h3>任务与验收</h3><button onclick="openDetail(1)">管理 ›</button></div>
 ${d.tasks.map((t, i) => `<div class="rated"><button class="pick" onclick="openDetail(1,'',${t.id})">${icon(t.state, states[t.state][1])}${esc(t.title)}<small class="tail">${formats[t.state]}</small></button>${markButton(t, i)}</div>`).join("") || "<small>暂无任务，可手动添加或由外部 Agent 写入。</small>"}
 <div class="divider"></div>
 <button id="path" class="border wide">${icon("copy")}复制会议路径</button>
 <button class="primary wide" onclick="openDetail(3)">给 Codex 的指令</button>`;
    setupNotes(d, notes, visibleCount);
    bindMarks(inspector, d, () => selected === id && select(id, true));
    if (active) {
      const input = $("#quickNote");
      input.focus({ preventScroll: true });
      input.setSelectionRange(active.selectionStart, active.selectionEnd);
    }
    $("#editEvent").onclick = () => edit(e);
    $("#path").onclick = () => copy(d.path);
    $("#picker").onchange = (ev) => bring(ev.target.files, id);
    inspector.querySelectorAll("[data-file]").forEach(
      (b) =>
        (b.onclick = () => {
          const f = files[b.dataset.file];
          openDetail(0, f.group + "/" + f.name);
        }),
    );
    dropOn(inspector, id);
    inspector.scrollTop = offset;
  } catch (err) {
    toast(err.message);
  }
}
function dropOn(el, id) {
  el.ondragover = (e) => {
    e.preventDefault();
    el.classList.add("drag");
  };
  el.ondragleave = () => el.classList.remove("drag");
  el.ondrop = (e) => {
    e.preventDefault();
    el.classList.remove("drag");
    droppedFiles(e.dataTransfer)
      .then((files) => bring(files, id))
      .catch((err) => toast(err.message));
  };
}
async function bring(files, id) {
  if (importing || !id || !files.length) return;
  importing = true;
  const errors = [];
  for (const f of files) {
    toast("复制中 · " + f.name);
    try {
      await upload(eventPath(id), f);
    } catch (e) {
      errors.push(f.name + " · " + e.message);
    }
  }
  importing = false;
  selected = id;
  await reload(true);
  toast(
    errors.length ? errors.join("，") : "已复制 " + files.length + " 个文件",
  );
}
document.addEventListener("paste", (e) => {
  if (e.target === $("#quickNote") && e.clipboardData.getData("text/plain")) return;
  if (!dialog.open && selected) {
    e.preventDefault();
    bring(pastedFiles(e), selected);
  }
});
function search(archive = false) {
  modal(
    archive ? "已归档事件" : "搜索所有日期",
    '<input id="query" style="margin-top:16px" autofocus placeholder="事件、项目、文件名、正文、任务或备注">' +
      importanceOptions(0, "全部") + '<div id="results"></div>',
  );
  const el = $("#query");
  const levels = dialog.querySelector(".mark-options");
  bindOptions(levels, () => run());
  let seq = 0;
  async function run() {
    const q = ++seq;
    try {
      const data = await api(
        "/events?" +
          new URLSearchParams({
            archive: archive ? "1" : "0",
            q: el.value.trim(),
            importance: Number(levels.dataset.value) || "",
          }),
      );
      if (q !== seq || el !== $("#query")) return;
      $("#results").innerHTML =
        data.events
          .reverse()
          .map(
            (e) =>
              `<button class="pick" data-key="${e.id}"><span><b>${esc(e.title)}</b><br><small>${esc(calendarName(e.calendar))} · ${label(e)}${e.match ? " · " + esc(e.match) : ""}</small>${e.matches ? `<br><small>${esc([...e.matches.tasks.map((t) => t.title), ...e.matches.files.map((f) => f.name)].join(" · "))}</small>` : ""}</span><span class="tail">${archive ? "恢复" : formats[e.status]}</span></button>`,
          )
          .join("") || '<p class="sub">没有匹配的事件</p>';
      $("#results")
        .querySelectorAll("button")
        .forEach(
          (b) =>
            (b.onclick = async () => {
              try {
                const e = data.events.find((x) => x.id === b.dataset.key);
                if (archive)
                  await api(eventPath(e.id) + "event", {
                    archived: false,
                    revision: e.revision,
                  });
                dialog.close();
                filter = "";
                calendarId = "";
                selected = e.id;
                focusDate = parse(e.date);
                miniMonth = focusDate;
                if (innerWidth <= 990) side.hidden = true;
                await reload(true);
                frameEvent(e);
              } catch (err) {
                failed(err);
              }
            }),
        );
    } catch (err) {
      failed(err);
    }
  }
  let delay;
  el.oninput = () => {
    seq++;
    $("#results").innerHTML = "";
    clearTimeout(delay);
    delay = setTimeout(run, 180);
  };
  run();
}
let generation = 0,
  version = "";
async function reload(force = false) {
  if (
    !force &&
    (dialog.open || drag || polling || importing || document.hidden)
  )
    return;
  const tick = ++generation;
  polling = true;
  try {
    const response = await fetch("/events", {
      headers: { "X-Version": force ? "" : version },
    });
    if (!response.ok) throw Error("暂时无法访问资料库");
    if (response.status === 204) {
      if (tick !== generation || drag) return;
      if (selected) await select(selected, true);
      $("#connection").textContent = "●  本地资料库已连接";
      if ($("#message").textContent.startsWith("刷新失败")) warn("");
      return;
    }
    const data = await response.json();
    if (tick !== generation || drag) return;
    version = response.headers.get("X-Version") || "";
    workspace = data.workspace || workspace;
    library = data.library;
    events = data.events;
    const key = JSON.stringify(data);
    if (key !== signature || force) {
      const initial = signature === undefined;
      signature = key;
      draw(initial);
      if (initial && selected)
        frameEvent(events.find((e) => e.id === selected));
    }
    warn(data.errors.join("\n"));
    $("#connection").textContent = "●  本地资料库已连接";
    if (selected) await select(selected, !force);
  } catch (err) {
    warn("刷新失败 · " + err.message);
    $("#connection").textContent = "未连接";
  } finally {
    if (tick === generation) polling = false;
  }
}
$("#today").onclick = () => navigate(new Date());
$("#new").onclick = () => edit();
$("#hamburger").onclick = () => (side.hidden = !side.hidden);
$("#prev").onclick = () => step(-1);
$("#next").onclick = () => step(1);
$("#miniPrev").onclick = () => {
  miniMonth = shiftMonth(miniMonth, -1);
  mini();
};
$("#miniNext").onclick = () => {
  miniMonth = shiftMonth(miniMonth, 1);
  mini();
};
$("#reset").onclick = () => {
  filter = "";
  draw();
};
$("#agent").innerHTML = icon("copy") + "复制资料库路径";
$("#agent").onclick = () => library && copy(library);
$("#archive").innerHTML = icon("history") + "已归档事件";
$("#archive").onclick = () => search(true);
$("#search").onclick = () => search();
document
  .querySelectorAll("[data-mode]")
  .forEach((b) => (b.onclick = () => navigate(focusDate, b.dataset.mode)));
document.onkeydown = (e) => {
  if (dialog.open || $("dialog.rating[open]")) return;
  if (e.key === "Escape") {
    cancelDrag();
    select("");
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    search();
  }
};
side.hidden = innerWidth <= 990;
reload(true);
setInterval(() => reload(), 2700);
setInterval(clockLine, 30000);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) reload(true);
});

window.addEventListener("beforeunload", (e) => {
  if (importing || savingNotes.size) {
    e.preventDefault();
    e.returnValue = "";
  }
});
if (params.get("new") === "1") edit();
