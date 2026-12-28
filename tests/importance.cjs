const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const child = require("node:child_process");

const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shijia-importance-"));
const env = { ...process.env, SHIJIA_HOME: path.join(tmp, "评审项目") };
const tool = path.join(root, "shijia.py");
const cli = (...args) =>
  JSON.parse(child.execFileSync("python3", [tool, ...args], { env }));

(async () => {
  let browser, server;
  try {
    cli("projects", "create", env.SHIJIA_HOME);
    const m = cli("meetings", "create", "--date", "2026-12-21",
      "--title", "消息中心评审", "--start", "09:00", "--end", "10:00");
    cli("meetings", "create", "--date", "2026-12-21",
      "--title", "产品周会", "--start", "11:00", "--end", "12:00");
    cli("tasks", "add", m.id, "--title", "确认消息入口", "--importance", "4");
    server = child.spawn("python3", [tool, "serve"], { env });
    const url = await new Promise((resolve) =>
      server.stdout.once("data", (data) => resolve(data.toString().match(/http:\S+/)[0])),
    );
    browser = await chromium.launch({ channel: "chrome" });
    const p = await browser.newPage({ viewport: { width: 1440, height: 980 } });
    p.setDefaultTimeout(5000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const button = (name, scope = p) => scope.getByRole("button", { name, exact: true });
    const rate = async (label, level) => {
      await p.getByRole("button", { name: new RegExp("^重要性 · " + label) }).click();
      const dlg = p.getByRole("dialog", { name: "设置重要性" });
      await button(level ? String(level) : "清除", dlg).click();
      await dlg.waitFor({ state: "hidden" });
      await p.getByRole("button", { name: new RegExp("^重要性 · " + label + ".* · " + (level || "未标记") + "$") }).waitFor();
    };
    await p.goto(url + "?date=2026-12-21&id=" + m.id);
    const form = p.locator("#noteForm");
    await form.waitFor();
    const colors = await form.locator("[data-level]:not([data-level='0'])")
      .evaluateAll((buttons) => buttons.map((b) => getComputedStyle(b).backgroundColor));
    assert.equal(new Set(colors).size, 5);
    await p.getByLabel("随手记", { exact: true }).fill("保持站内通知，不添加短信推送。");
    await button("5", form).click();
    await button("添加一条").click();
    await p.getByText("保持站内通知，不添加短信推送。").waitFor();
    assert.equal(await button("未标记", form).getAttribute("aria-pressed"), "true");
    await p.locator("#picker").setInputFiles(["会议纪要.md", "界面方案.txt"].map(
      (name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("演示文件") }),
    ));
    await rate("会议纪要", 5);
    await rate("界面方案", 2);
    await rate("随手记", 3);
    await rate("随手记", 5);
    await rate("确认消息入口", 1);
    if (process.env.IMPORTANCE_PREVIEW)
      await p.locator("#inspector").screenshot({ path: process.env.IMPORTANCE_PREVIEW });
    await p.reload();
    await p.getByRole("button", { name: /重要性 · 会议纪要.md · 5/ }).waitFor();
    await p.getByRole("button", { name: /搜索事件/ }).click();
    await button("5", p.locator("#dialog")).click();
    await p.locator("#results").getByText(/会议纪要.md/).waitFor();
    assert.equal(await p.locator("#results button").count(), 1);
    await p.locator("#results button").first().click();
    await p.getByRole("button", { name: /^展开详情/ }).click();
    await rate("界面方案", 0);
    await rate("会议纪要", 4);
    await p.getByRole("button", { name: /^任务与验收/ }).first().click();
    await button("手动添加").click();
    await p.getByLabel("任务名称").fill("移除短信开关");
    await button("5", p.locator("#edit")).click();
    await button("创建任务").click();
    await p.getByRole("button", { name: /重要性 · 移除短信开关 · 5/ }).waitFor();
    await rate("确认消息入口", 2);
    const snapshot = cli("meetings", "show", m.id);
    assert.deepEqual(snapshot.tasks.map((t) => t.importance), [5, 2]);
    assert.equal(snapshot.files.find((f) => f.name === "界面方案.txt").importance, 0);
    assert.equal(snapshot.files.find((f) => f.name === "会议纪要.md").importance, 4);
    const match = cli("meetings", "list", "--importance", "5").events[0].matches;
    assert.equal(match.tasks[0].title, "移除短信开关");
    assert.equal(match.files.length, 1);
    assert(match.files[0].name.startsWith("随手记/"));
    assert.deepEqual(errors, []);
    console.log("PASS importance · five colours · sidebar · search · detail · tasks · CLI");
  } finally {
    if (browser) await browser.close();
    if (server) server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
