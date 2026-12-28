const { chromium } = require("playwright-core");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  child = require("node:child_process"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shijia-"));
const env = { ...process.env, SHIJIA_HOME: temp };
const cli = (...a) =>
  JSON.parse(
    child
      .execFileSync("python3", [path.join(root, "shijia.py"), ...a], { env })
      .toString(),
  );
const server = child.spawn("python3", [path.join(root, "shijia.py"), "serve"], {
  env,
});
(async () => {
  let b;
  try {
    const url = await new Promise((r) =>
      server.stdout.once("data", (d) => r(d.toString().match(/http:\S+/)[0])),
    );
    b = await chromium.launch({ channel: "chrome" });
    const p = await b.newPage({
      viewport: { width: 1440, height: 940 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log(e);
    });
    const btn = (name) =>
      p.getByRole("button", { name, exact: typeof name === "string" }).click();
    const field = (name) => p.getByLabel(name);
    const view = () =>
      p.getByText("本地资料库已连接", { exact: false }).waitFor();
    const text = (s) => p.getByText(s, { exact: true }).first().waitFor();
    const file = (name, body) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from(body),
    });
    await p.goto(url + "?date=2026-12-21");
    await view();
    const col = await p.locator(".col").first().boundingBox();
    const x = col.x + 30,
      y = col.y + 9 * 76 + 1;
    await p.mouse.move(x, y);
    await p.mouse.down();
    await p.mouse.move(x, y + 76, { steps: 10 });
    await p.mouse.up();
    assert.equal(await field("开始时间").inputValue(), "09:00");
    assert.equal(await field("结束时间").inputValue(), "10:00");
    await field("事件名称").fill("搜索需求");
    await field("关联代码项目").fill("/tmp/demo");
    await btn("创建事件");
    await p.locator("#picker").waitFor({ state: "attached" });
    const m = cli("meetings", "list").events[0];
    assert.equal(m.date, "2026-12-21");
    const show = () => cli("meetings", "show", m.id);
    await p
      .locator("#picker")
      .setInputFiles(file("逐字稿.txt", "09:12 请添加搜索框"));
    await p.getByText("逐字稿.txt", { exact: false }).waitFor();
    await p.locator("#picker").setInputFiles(file("逐字稿.txt", "不能替换"));
    await p.getByText(/同名文件已存在/).waitFor();
    assert.equal(
      fs.readFileSync(path.join(m.path, "原始资料", "逐字稿.txt"), "utf8"),
      "09:12 请添加搜索框",
    );
    await p.evaluate(() => navigator.clipboard.writeText("聊天补充内容"));
    await p.keyboard.press("Meta+v");
    await p
      .getByText(/聊天记录_/)
      .first()
      .waitFor();
    await btn("编辑事件");
    await field("事件名称").fill("检索评审");
    await btn("保存修改");
    await p.getByRole("heading", { name: "检索评审" }).waitFor();
    assert.equal(show().path, m.path);
    await btn("给 Codex 的指令");
    await btn("整理并开发");
    assert.equal(await field("目标代码项目").inputValue(), "/tmp/demo");
    await btn("复制指令");
    const prompt = await p.evaluate(() => navigator.clipboard.readText());
    assert(prompt.includes(m.id) && prompt.includes(m.path));
    assert(prompt.includes(show().cli));
    assert(prompt.includes(path.join(root, "AGENTS.md")));
    await btn("＋ 新建文档");
    await field("内容").fill("未解决事项");
    await btn("保存文档");
    await text("未解决事项");
    await p.getByRole("button", { name: /^逐字稿\.txt/ }).click();
    await text("09:12 请添加搜索框");
    await btn("从文件新建任务");
    await field("任务名称").fill("添加搜索框");
    await field("验收标准").fill("显示搜索框");
    await btn("创建任务");
    await p.getByRole("heading", { name: "添加搜索框" }).waitFor();
    assert.equal(show().tasks[0].source, "逐字稿.txt");
    cli("tasks", "add", m.id, "--by", "Codex", "--title", "新增外部任务");
    await text("新增外部任务");
    cli(
      "tasks",
      "submit",
      m.id,
      "1",
      "--by",
      "Codex",
      "--result",
      "完成",
      "--proof",
      "见测试报告",
    );
    await field("验收意见").fill("需要回归");
    await btn("退回修改");
    await p.getByText(/退回原因/).waitFor();
    assert.equal(show().tasks[0].opinion, "需要回归");
    await field("当前进度").fill("本地草稿");
    cli(
      "tasks",
      "update",
      m.id,
      "1",
      "--state",
      "doing",
      "--progress",
      "外部记录",
    );
    await text("有新版本");
    assert.equal(await field("当前进度").inputValue(), "本地草稿");
    p.once("dialog", (d) => d.accept());
    await btn("刷新");
    await p.waitForFunction(
      () => document.querySelector("#progress")?.value === "外部记录",
    );
    await field("执行结果").fill("已验证");
    await btn("提交验收");
    await btn("验收通过");
    await btn("重新打开").catch((e) => {
      throw e;
    });
    await field("执行结果").fill("复核");
    await btn("提交验收");
    await btn("验收通过");
    await p.getByRole("button", { name: "重新打开" }).waitFor();
    assert.equal(show().tasks[0].state, "done");
    await btn("‹ 返回日历");
    await view();
    const create = (date, title, start, end) =>
      cli(
        "meetings",
        "create",
        "--date",
        date,
        "--title",
        title,
        "--start",
        start,
        "--end",
        end,
      );
    const other = create("2026-12-21", "同期会议", "09:15", "10:15");
    create("2026-12-28", "周一同步", "13:30", "14:30");
    await text("同期会议");
    const [one, two] = await Promise.all(
      [m, other].map((o) =>
        p.locator('[data-id="' + o.id + '"]').boundingBox(),
      ),
    );
    assert(one.x + one.width <= two.x);
    await btn("下一页");
    await text("周一同步");
    await btn("日");
    assert.equal(await p.locator(".col").count(), 1);
    await btn("月");
    assert.equal(await p.locator(".monthday").count(), 42);
    await btn(/搜索事件/);
    await p.locator("#query").fill("逐字稿");
    await p.locator("#results button").first().click();
    await btn("编辑事件");
    p.once("dialog", (d) => d.accept());
    await btn("归档事件");
    await p.locator("#inspector").waitFor({ state: "hidden" });
    assert.equal(cli("meetings", "list", "--archived").events.length, 1);
    await btn("已归档事件");
    await p.locator("#results button").first().click();
    await p.locator("#inspector").waitFor();
    assert.equal(cli("meetings", "list", "--archived").events.length, 0);
    await p.setViewportSize({ width: 390, height: 844 });
    assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log("PASS calendar / files / tasks / Agent / conflicts / archive");
  } finally {
    server.kill();
    if (b) await b.close();
    fs.rmSync(temp, { recursive: true });
  }
})();
