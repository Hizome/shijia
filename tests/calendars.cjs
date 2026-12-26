const { chromium } = require("playwright-core");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  child = require("node:child_process"),
  assert = require("node:assert/strict");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shijia-v11-"));
const env = { ...process.env, SHIJIA_HOME: temp };
const server = child.spawn("/usr/bin/python3", ["shijia.py", "serve"], { env });
(async () => {
  let b;
  try {
    const url = await new Promise((r) =>
      server.stdout.once("data", (d) => r(d.toString().match(/http:\S+/)[0])),
    );
    b = await chromium.launch({ channel: "chrome" });
    const p = await b.newPage({ viewport: { width: 1440, height: 940 } });
    p.setDefaultTimeout(4000);
    await p.goto(url);
    const click = (name) => p.getByRole("button", { name }).click();
    await click("新增日历");
    await p.getByLabel("日历名称").fill("团队讨论");
    await click("保存日历");
    await p
      .locator(".calPick.active")
      .filter({ hasText: "团队讨论" })
      .waitFor();
    await click("新建事件");
    assert.equal(
      await p.locator("select[name=calendar] option:checked").innerText(),
      "团队讨论",
    );
    await p.getByLabel("事件名称").fill("周四需求评审");
    await click("创建事件");
    await p.locator(".event").first().waitFor();
    await click(/^默认日历/);
    assert.equal(await p.locator(".event").count(), 0);
    await click("全部日历");
    assert.equal(await p.locator(".event").count(), 1);
    await click("操作记录");
    await p.locator("#journal").getByText("新建事件").waitFor();
    await p.locator("#journal").getByText("新增日历").waitFor();
    console.log("PASS multiple calendars / event filtering / history");
  } finally {
    server.kill();
    if (b) await b.close();
    fs.rmSync(temp, { recursive: true });
  }
})();
