const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const paths = {
  plus: "M12 5v14M5 12h14",
  ai: "M10 4Q10 12 2 13Q10 13 10 22Q11 13 19 13Q11 12 10 4ZM19 2v6m-3-3h6",
  edit: "M15 5l4 4M4 20l5-1L21 7a3 3 0 00-4-4L5 15z",
  file: "M5 2h10l4 4v16H5zM14 2v6h5M9 12h6m-6 4h6",
  list: "M9 5h12M9 12h12M9 19h12M2 5l1 1 3-3m-4 9 1 1 3-3m-4 9 1 1 3-3",
  history: "M3 12a9 9 0 109-9q-5 0-9 5M3 3v5h5m4-1v6l4 2",
  export: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  pending: "M21 12a9 9 0 11-18 0 9 9 0 1118 0ZM12 7v5l3 2",
  done: "M21 12a9 9 0 11-18 0 9 9 0 1118 0ZM8 12l3 3 5-6",
  doing: "M21 12a9 9 0 11-18 0 9 9 0 1118 0ZM12 7v10a5 5 0 000-10Z",
  todo: "M21 12a9 9 0 11-18 0 9 9 0 1118 0Z",
  back: "M9 5l-6 6 6 6M3 11h11q7 0 7 9",
  check: "M4 12l5 5L20 6",
  close: "M5 5l14 14M5 19L19 5",
  copy: "M9 9h12v12H9zM5 15H3V3h12v2",
  user: "M16 7a4 4 0 11-8 0 4 4 0 118 0ZM4 21q0-7 8-7t8 7",
  bot: "M4 7h16v13H4zM12 3v4M9 12v2m6-2v2M2 12v3m20-3v3",
};
const icon = (k, c = "currentColor") =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="' +
  c +
  '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[k] +
  '"/></svg>';
const states = {
  done: ["已通过", "#108065", "#e4f7ef"],
  pending: ["待验收", "#ac6004", "#fff2db"],
  doing: ["进行中", "#225fdc", "#e7efff"],
  back: ["需修改", "#c34833", "#ffede7"],
  todo: ["待开始", "#65738a", "#eff2f6"],
};

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) =>
  [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
const parse = (s) => new Date(s + "T12:00:00");
const fmt = (m) => pad(Math.floor(m / 60)) + ":" + pad(m % 60);
const mins = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
const stamp = () =>
  ymd(new Date()) +
  "_" +
  new Date().toTimeString().slice(0, 8).replaceAll(":", "") +
  "_" +
  Math.floor(Math.random() * 1000);
const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
const weekDay = (d) => (d.getDay() + 6) % 7;
const eventPath = (id) => "/m/" + id + "/";
const isQuickNote = (file) =>
  file.group === "原始资料" &&
  /^随手记\/\d{4}-\d{2}-\d{2}_\d{6}_\d{3}_[a-f0-9]{8}\.txt$/.test(file.name);
function noteHTML(text) {
  // Escape every segment, including the displayed URL. Never render pasted HTML.
  return text.split(/(https?:\/\/[^\s<>"'，。！？、；：（）【】「」]+)/gi).map((part, i) => {
    if (i % 2 === 0) return esc(part);
    const url = part.replace(/[.,!?;:]+$/, "");
    try {
      const link = new URL(url);
      if (["http:", "https:"].includes(link.protocol) && link.hostname)
        return `<a href="${esc(link.href)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>` +
          esc(part.slice(url.length));
    } catch {}
    return esc(part);
  }).join("");
}
const label = (e) =>
  e.date +
  " 周" +
  weekdays[weekDay(parse(e.date))] +
  "　" +
  e.start +
  " – " +
  e.end;
const sizeLabel = (n) =>
  n < 1024
    ? n + " B"
    : n < 1048576
      ? (n / 1024).toFixed(1) + " KB"
      : (n / 1048576).toFixed(1) + " MB";
const formats = {
  todo: "待开始",
  doing: "进行中",
  done: "已通过",
  back: "需修改",
  pending: "待验收",
  empty: "待整理",
};
async function api(url, body) {
  const r = await fetch(
    url,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "X-Shijia": "local", "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!r.ok) throw Error(await r.json());
  return r.json();
}
async function upload(base, file, group = "原始资料", level = 0) {
  const r = await fetch(
    base +
      "import/" +
      encodeURIComponent(group) +
      "/" +
      encodeURIComponent(importName(file)) +
      (level ? "?importance=" + level : ""),
    { method: "POST", headers: { "X-Shijia": "local" }, body: file },
  );
  if (!r.ok) throw Error(await r.json());
}
function pastedFiles(e) {
  const data = e.clipboardData;
  if (data.files.length)
    return Array.from(data.files).map(
      (f) =>
        new File(
          [f],
          "粘贴_" + stamp() + "." + (f.name.split(".").pop() || "png"),
          { type: f.type },
        ),
    );
  const text = data.getData("text/plain");
  return text.trim()
    ? [new File([text], "聊天记录_" + stamp() + ".txt", { type: "text/plain" })]
    : [];
}
window.addEventListener("dragover", (e) => {
  if (e.dataTransfer.types.includes("Files")) e.preventDefault();
});
window.addEventListener("drop", (e) => {
  if (e.dataTransfer.types.includes("Files")) e.preventDefault();
});

const importName = (file) =>
  file.entryPath || file.webkitRelativePath || file.name;
const visibleFile = (file) =>
  !importName(file)
    .split("/")
    .some((s) => s.startsWith("."));
async function droppedFiles(data) {
  const entries = Array.from(data.items, (i) => i.webkitGetAsEntry?.()).filter(
    Boolean,
  );
  if (!entries.length) return Array.from(data.files);
  const result = [];
  async function visit(entry) {
    if (entry.name.startsWith(".")) return;
    if (entry.isFile) {
      const file = await new Promise((ok, fail) => entry.file(ok, fail));
      file.entryPath = entry.fullPath.slice(1);
      result.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      while (true) {
        const items = await new Promise((ok, fail) =>
          reader.readEntries(ok, fail),
        );
        if (!items.length) break;
        for (const item of items) await visit(item);
      }
    }
  }
  for (const entry of entries) await visit(entry);
  return result;
}

// Zero represents the absence of a rating, never a sixth level.
function importanceOptions(value = 0, clear = "未标记", caption = "重要性") {
  return `<div class="mark-options" role="group" aria-label="重要性" data-value="${value}">
    ${caption ? `<span>${caption}</span>` : ""}
    ${[1, 2, 3, 4, 5, 0].map((n) =>
      `<button type="button" data-level="${n}" aria-pressed="${n === value}"
        title="${n ? "重要性 " + n : clear}">${n || clear}</button>`
    ).join("")}</div>`;
}
function bindOptions(group, changed) {
  group.onclick = (event) => {
    const button = event.target.closest("button[data-level]");
    if (!button || button.disabled) return;
    group.dataset.value = button.dataset.level;
    for (const b of group.querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b === button));
    changed?.(Number(group.dataset.value));
  };
}
function markButton(item, index) {
  const level = item.importance || 0;
  const title = "重要性 · " + (item.title || item.name) + " · " + (level || "未标记");
  return `<button type="button" class="mark" data-level="${level}"
    data-${item.group ? "rate-file" : "rate-task"}="${index}" aria-haspopup="dialog"
    aria-label="${esc(title)}" title="${esc(title)}">${level || "标记"}</button>`;
}

function bindMarks(container, data, refresh, canEdit) {
  container.onclick = (e) => {
    const button = e.target.closest("button.mark");
    if (!button || (canEdit && !canEdit())) return;
    const isFile = button.hasAttribute("data-rate-file");
    const item = isFile ? data.files[button.dataset.rateFile] : data.tasks[button.dataset.rateTask];
    const currentLevel = item.importance || 0;
    const modal = document.createElement("dialog");
    modal.className = "rating";
    modal.setAttribute("aria-label", "设置重要性");
    modal.innerHTML = `<header><strong>设置重要性</strong><button aria-label="关闭">×</button></header>
      <p>${esc(isFile ? item.name : item.title)}</p>
      <small>1 最低，5 最高 · 选择后立即保存</small>
      ${importanceOptions(currentLevel, "清除", "")}`;
    document.body.append(modal);
    modal.onclose = () => modal.remove();
    modal.querySelector("header button").onclick = () => modal.close();
    bindOptions(modal.querySelector(".mark-options"), async (level) => {
      if (level === currentLevel) return modal.close();
      for (const b of modal.querySelectorAll("button")) b.disabled = true;
      const body = isFile
        ? { group: item.group, name: item.name, previous: currentLevel, mtime: item.mtime }
        : { task: item.id, version: data.version };
      try {
        await api(eventPath(data.event.id) + "importance", { ...body, importance: level });
        toast(level ? "已标为 " + level + " 级" : "已清除重要性");
      } catch (err) {
        toast("未保存 · " + err.message);
      } finally {
        modal.close();
        await refresh();
      }
    });
    modal.showModal();
  };
}
