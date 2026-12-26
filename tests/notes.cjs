const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const child = require("node:child_process");

const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "shijia-notes-"));
const project = path.join(tmp, "测试项目");
const env = { ...process.env, SHIJIA_HOME: project };
const tool = path.join(root, "shijia.py");
const cli = (...args) =>
  JSON.parse(child.execFileSync("python3", [tool, ...args], { env }));
const create = (title, start, end) =>
  cli("meetings", "create", "--date", "2026-12-21", "--title", title,
    "--start", start, "--end", end);

(async () => {
  let browser, server;
  try {
    cli("projects", "create", project);
    const a = create("搜索需求评审", "09:00", "10:00");
    const b = create("产品周会", "11:00", "12:00");
    server = child.spawn("python3", [tool, "serve"], { env });
    const url = await new Promise((resolve) =>
      server.stdout.once("data", (data) => resolve(data.toString().match(/http:\S+/)[0])),
    );
    browser = await chromium.launch({ channel: "chrome" });
    const p = await browser.newPage({
      viewport: { width: 1440, height: 940 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(url + "?date=2026-12-21");
    const choose = async (item) => {
      await p.getByRole("button", { name: new RegExp(item.title) }).first().click();
      await p.getByRole("heading", { name: item.title }).waitFor();
    };
    await choose(a);
    const field = p.getByRole("textbox", { name: "随手记" });
    const add = p.getByRole("button", { name: "添加一条" });
    const list = p.locator("#noteList");
    const show = (event) => cli("meetings", "show", event.id);
    await field.fill("   ");
    assert(await add.isDisabled());
    await field.fill("下次评审前确认");
    await field.press("Enter");
    await field.pressSequentially("v2");
    await add.click();
    await list.getByText("下次评审前确认").waitFor();
    assert.equal(await field.inputValue(), "");
    const link = "https://example.feishu.cn/docx/demo?a=1&b=2";
    await p.evaluate((v) => navigator.clipboard.writeText(v), "文档 " + link + "。");
    await field.focus();
    await p.keyboard.press(process.platform === "darwin" ? "Meta+v" : "Control+v");
    assert.equal(await field.inputValue(), "文档 " + link + "。");
    assert.equal(show(a).files.length, 1);
    await field.press("Control+Enter");
    const anchor = list.getByRole("link", { name: link });
    assert.equal(await anchor.getAttribute("href"), link);
    assert.equal(await anchor.getAttribute("target"), "_blank");
    await field.fill("补充空状态提示");
    await field.press("Meta+Enter");
    await list.getByText("补充空状态提示").waitFor();
    if (process.env.NOTE_PREVIEW)
      await p.locator("#inspector").screenshot({ path: process.env.NOTE_PREVIEW });
    await field.fill("未提交草稿");
    await choose(b);
    assert.equal(await field.inputValue(), "");
    assert.equal(await list.locator("article").count(), 0);
    await choose(a);
    assert.equal(await field.inputValue(), "未提交草稿");
    await p.reload();
    await list.getByText("补充空状态提示").waitFor();
    assert.equal(await field.inputValue(), "未提交草稿");
    const fourth = "第四条 <b>保留原文</b>";
    await field.fill(fourth);
    await p.route("**/import/**", (r) => r.abort(), { times: 1 });
    await add.click();
    await p.getByText(/未能添加/).waitFor();
    assert.equal(await field.inputValue(), fourth);
    await add.click();
    await list.getByText(fourth).waitFor();
    await p.getByRole("button", { name: /显示更早/ }).click();
    await list.getByText("下次评审前确认").waitFor();
    const files = show(a).files;
    assert.equal(files.length, 4);
    assert.equal(show(b).files.length, 0);
    assert(files.every((f) => f.group === "原始资料" && f.name.startsWith("随手记/")));
    assert.equal(fs.readFileSync(path.join(a.path, files[0].group, files[0].name), "utf8"),
      "下次评审前确认\nv2");
    assert.equal(cli("meetings", "list", "--query", "补充空状态提示").events[0].id, a.id);
    const zip = path.join(tmp, "导出.shijia.zip");
    const restored = path.join(tmp, "还原");
    cli("projects", "export", zip);
    cli("projects", "import", zip, restored);
    for (const f of files) {
      const file = path.join(path.basename(a.path), f.group, f.name);
      assert.deepEqual(fs.readFileSync(path.join(project, file)), fs.readFileSync(path.join(restored, file)));
    }
    await anchor.locator("xpath=../..").getByRole("button", { name: "查看" }).click();
    await p.locator("#body").getByRole("link", { name: link }).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS sidebar notes · multiline · paste · links · draft isolation · retry · search · ZIP roundtrip");
  } finally {
    if (browser) await browser.close();
    if (server) server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
