import { Builder, By, Key } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox.js";
import { createServer } from "node:http";
import {
  readFile,
  cp,
  mkdtemp,
  writeFile,
  rm,
  mkdir,
  appendFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const root = process.cwd();
const temp = await mkdtemp(path.join(tmpdir(), "xbw-firefox-"));
await cp("dist", temp, { recursive: true });
const manifest = JSON.parse(
  await readFile(path.join(temp, "manifest.json"), "utf8"),
);
manifest.content_scripts[0].matches.push("http://127.0.0.1/*");
manifest.host_permissions.push("http://127.0.0.1/*");
await writeFile(path.join(temp, "manifest.json"), JSON.stringify(manifest));
await appendFile(
  path.join(temp, "content.js"),
  "\n" + (await readFile("tests/test-bridge.js", "utf8")),
);
const html = await readFile("tests/fixture.html");
const server = createServer(async (req, res) => {
  try {
    if (req.url === "/manager") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/manager.css"></head><body><div id="app"></div><script src="/test-stub.js"></script><script src="/manager.js"></script></body></html>',
      );
    } else if (req.url === "/test-stub.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end(await readFile("tests/test-stub.js"));
    } else if (["/manager.js", "/manager.css", "/theme.css"].includes(req.url)) {
      res.writeHead(200, {
        "content-type": req.url.endsWith(".js")
          ? "text/javascript"
          : "text/css",
      });
      res.end(await readFile("dist" + req.url));
    } else {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
    }
  } catch {
    res.writeHead(500);
    res.end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
let driver;
await mkdir("test-results", { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const opts = new firefox.Options()
    .setBinary("/Applications/Firefox.app/Contents/MacOS/firefox")
    .addArguments("-headless");
  const service = new firefox.ServiceBuilder(
    path.resolve("node_modules/.bin/geckodriver"),
  );
  driver = await new Builder()
    .forBrowser("firefox")
    .setFirefoxOptions(opts)
    .setFirefoxService(service)
    .build();
  await driver.manage().window().setRect({ width: 1440, height: 900 });
  await driver.installAddon(temp, true);
  await driver.get(`http://127.0.0.1:${server.address().port}/`);
  const originalHandle = await driver.getWindowHandle();
  await driver.wait(
    async () =>
      driver.executeScript(
        'return !!document.querySelector("#xbw-root")?.shadowRoot?.querySelector(".shelf")',
      ),
    15000,
    "content script was not injected",
  );
  const active = () =>
    driver.executeScript(
      'return document.querySelector("#xbw-root").shadowRoot.querySelector(".active") !== null',
    );
  const target = async (selector) =>
    driver.executeScript(
      `const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.left+r.width*.45),y:Math.round(r.top+Math.min(70,r.height/2))}`,
    );
  const folder = async () =>
    driver.executeScript(
      'const r=document.querySelector("#xbw-root").shadowRoot.querySelector("[data-folder]").getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}',
    );
  const down = async (p) =>
    driver
      .actions({ async: true })
      .move({ x: p.x, y: p.y, duration: 0 })
      .press()
      .perform();
  const up = async (p) =>
    driver
      .actions({ async: true })
      .move({ x: p.x, y: p.y, duration: 100 })
      .release()
      .perform();
  let p = await target('article:first-of-type [data-testid="tweetText"]');
  await down(p);
  await sleep(450);
  await up(p);
  await sleep(150);
  assert.equal(await active(), false, "short click must not activate");
  assert.equal(
    await driver.executeScript("return window.fixtureClicks"),
    1,
    "short click reaches X",
  );
  await down(p);
  await driver
    .actions({ async: true })
    .move({ x: p.x + 30, y: p.y + 30, duration: 100 })
    .perform();
  await sleep(2100);
  await up({ x: p.x + 30, y: p.y + 30 });
  assert.equal(await active(), false, "moving must cancel long press");
  await down(p);
  await sleep(2300);
  assert.equal(await active(), true, "long press activates overlay");
  await writeFile(
    "test-results/overlay.png",
    await driver.takeScreenshot(),
    "base64",
  );
  let f = await folder();
  await up(f);
  await sleep(700);
  assert.equal(await active(), true, "drop must keep mode active");
  await driver.executeScript(
    'document.querySelector("#xbw-root").shadowRoot.querySelector("[data-action=manager]").click()',
  );
  await driver.wait(
    async () => (await driver.getAllWindowHandles()).length === 2,
    10000,
    "manager tab not opened",
  );
  let handles = await driver.getAllWindowHandles();
  await driver.switchTo().window(originalHandle);
  const beforeManager = [...handles];
  await driver.executeScript("window.open('/manager','_blank')");
  await driver.wait(
    async () => (await driver.getAllWindowHandles()).length === 3,
    5000,
  );
  handles = await driver.getAllWindowHandles();
  const managerHandle = handles.find((h) => !beforeManager.includes(h));
  await driver.switchTo().window(managerHandle);
  await driver.wait(
    async () =>
      driver.executeScript('return !!document.querySelector(".post-card")'),
    10000,
    "saved post not displayed",
  );
  const state = async () =>
    driver.executeAsyncScript(
      'const done=arguments[arguments.length-1]; browser.runtime.sendMessage({channel:"xbw",type:"snapshot"}).then(done)',
    );
  let snapshot = (await state()).data;
  assert.equal(snapshot.posts.length, 1);
  assert.equal(snapshot.posts[0].id, "10001");
  const oldTime = snapshot.posts[0].savedAt;
  await writeFile(
    "test-results/manager-feed.png",
    await driver.takeScreenshot(),
    "base64",
  );
  await driver.findElement(By.css('[data-view="icons"]')).click();
  assert.ok(await driver.findElement(By.css(".posts.icons")));
  await writeFile(
    "test-results/manager-icons.png",
    await driver.takeScreenshot(),
    "base64",
  );
  await driver.findElement(By.css('[data-view="list"]')).click();
  assert.ok(await driver.findElement(By.css(".posts.list")));
  await driver.findElement(By.css('[data-nav="settings"]')).click();
  assert.deepEqual(await driver.executeScript(
    'return Array.from(document.querySelector("#setting-holdMs").options, (option) => option.textContent)',
  ), ["0.1秒", "0.5秒", "1秒", "2秒", "5秒"]);
  await writeFile(
    "test-results/settings.png",
    await driver.takeScreenshot(),
    "base64",
  );
  const chooseHold = async (ms) => {
    await driver.findElement(By.css(`#setting-holdMs option[value="${ms}"]`)).click();
    await driver.wait(async () => (await state()).data.settings.holdMs === ms, 5000, "the hold preset is saved");
  };
  await chooseHold(100);
  await driver.switchTo().window(originalHandle);
  await sleep(400);
  await driver.actions().sendKeys("s").perform();
  assert.equal(await active(), false, "the original mode is closed before testing the faster preset");
  p = await target('article:first-of-type [data-testid="tweetText"]');
  await down(p);
  await sleep(180);
  assert.equal(await active(), true, "the 0.1 second preset activates on a short hold");
  f = await folder();
  await up(f);
  await sleep(600);
  await driver.switchTo().window(managerHandle);
  await chooseHold(500);
  snapshot = (await state()).data;
  assert.equal(
    snapshot.posts.length,
    1,
    "duplicate within folder must replace",
  );
  assert.ok(
    snapshot.posts[0].savedAt > oldTime,
    "duplicate must update saved time",
  );
  const invoke = (type, payload = {}) =>
    driver.executeAsyncScript(
      "const done=arguments[arguments.length-1]; browser.runtime.sendMessage(arguments[0]).then(done)",
      { channel: "xbw", type, ...payload },
    );
  const backup = (await invoke("exportBackup")).data;
  await driver.findElement(By.css('[data-nav="all"]')).click();
  await driver.findElement(By.css('[data-action="new-folder"]')).click();
  await driver.findElement(By.id("folder-name")).sendKeys("資料");
  await driver
    .findElement(By.css('#folder-form button[type="submit"]'))
    .click();
  await driver.wait(
    async () => (await state()).data.folders.length === 2,
    5000,
  );
  await driver.wait(
    async () =>
      driver.executeScript('return !document.querySelector(".dialog")'),
    5000,
    "folder dialog did not close",
  );
  snapshot = (await state()).data;
  const newFolder = snapshot.folders.find((x) => x.name === "資料");
  assert.ok(newFolder, "folder creation");
  await driver.findElement(By.css('[data-action="post-menu"]')).click();
  await driver.executeScript(
    'document.getElementById("destination").value=arguments[0];document.getElementById("move-form").requestSubmit()',
    newFolder.id,
  );
  await driver.wait(
    async () => (await state()).data.posts[0].folderId === newFolder.id,
    5000,
    "move through manager",
  );
  await driver.wait(
    async () =>
      driver.executeScript('return !document.querySelector(".dialog")'),
    5000,
    "move dialog did not close",
  );
  await driver
    .findElement(
      By.css(`[data-action="folder-menu"][data-id="${newFolder.id}"]`),
    )
    .click();
  await driver
    .findElement(By.css('[data-action="confirm-delete-folder"]'))
    .click();
  await driver
    .findElement(By.css('[data-action="delete-folder-inbox"]'))
    .click();
  await driver.wait(
    async () => (await state()).data.posts[0].folderId === "__inbox__",
    5000,
    "folder deletion moves posts to inbox",
  );
  snapshot = (await state()).data;
  assert.equal(snapshot.folders.length, 1);
  const badBackup = structuredClone(backup);
  badBackup.posts[0].folderId = "missing-folder";
  const invalid = await invoke("restoreBackup", { backup: badBackup });
  assert.equal(invalid.ok, false, "invalid backup must be rejected");
  assert.equal(
    (await state()).data.posts[0].folderId,
    "__inbox__",
    "invalid restore must not change saved data",
  );
  assert.equal((await invoke("restoreBackup", { backup })).ok, true);
  snapshot = (await state()).data;
  assert.equal(snapshot.posts[0].folderId, "starter");
  const now = Date.now();
  const largeBackup = {
    format: "x-bookmark-workspace",
    version: 1,
    settings: backup.settings,
    folders: Array.from({ length: 350 }, (_, i) => ({
      id: `folder-${i}`,
      name: `資料 ${i}`,
      color: "#368dd6",
      createdAt: now,
      updatedAt: now,
      order: i,
    })),
    posts: Array.from({ length: 1200 }, (_, i) => ({
      folderId: `folder-${i % 350}`,
      url: `https://x.com/test/status/${20000 + i}`,
      text: `保存したポスト ${i}`,
      author: "Test",
      savedAt: now + i,
    })),
  };
  assert.equal(
    (await invoke("restoreBackup", { backup: largeBackup })).ok,
    true,
  );
  snapshot = (await state()).data;
  assert.equal(snapshot.folders.length, 350);
  assert.equal(snapshot.posts.length, 1200);
  await driver.wait(
    async () =>
      driver.executeScript(
        'return document.querySelectorAll("[data-post]").length===100',
      ),
    10000,
    "large collection uses incremental rendering",
  );
  await driver.manage().window().setRect({ width: 390, height: 844 });
  await sleep(300);
  assert.equal(
    await driver.executeScript(
      "return document.documentElement.scrollWidth<=window.innerWidth",
    ),
    true,
    "narrow page must not overflow horizontally",
  );
  await writeFile(
    "test-results/manager-narrow.png",
    await driver.takeScreenshot(),
    "base64",
  );
  await driver.manage().window().setRect({ width: 1440, height: 900 });
  assert.equal((await invoke("restoreBackup", { backup })).ok, true);
  await invoke("saveSettings", { settings: { exitOnBlankClick: false } });
  await driver.switchTo().window(originalHandle);
  await driver.navigate().refresh();
  await driver.wait(active, 10000, "mode should restore on refresh");
  await driver.actions().sendKeys(Key.ESCAPE).perform();
  assert.equal(await active(), true, "Escape must not exit");
  await driver
    .actions({ async: true })
    .move({ x: 1000, y: 700, duration: 0 })
    .click()
    .perform();
  assert.equal(await active(), true, "outside click must not exit");
  await driver.executeScript(
    'document.querySelector("#xbw-root").shadowRoot.querySelector("[data-action=new]").click();document.querySelector("#xbw-root").shadowRoot.querySelector("#new-folder").focus()',
  );
  await driver.actions().sendKeys("s").perform();
  assert.equal(await active(), true, "typing S in an input must not exit");
  assert.equal(
    await driver.executeScript(
      'return document.querySelector("#xbw-root").shadowRoot.querySelector("#new-folder").value',
    ),
    "s",
  );
  await driver.executeScript(
    'document.querySelector("#xbw-root").shadowRoot.querySelector("[data-view=grid]").focus()',
  );
  await driver.actions().sendKeys("s").perform();
  await sleep(300);
  assert.equal(await active(), false, "S must exit");
  const clicksBefore = await driver.executeScript(
    "return window.fixtureClicks",
  );
  p = await target('article:first-of-type [data-testid="tweetText"]');
  await down(p);
  await up(p);
  await sleep(100);
  assert.equal(
    await driver.executeScript("return window.fixtureClicks"),
    clicksBefore + 1,
    "normal click works after mode exits",
  );
  assert.equal(
    await driver.executeScript("return getComputedStyle(document.body).filter"),
    "none",
    "background blur is removed on exit",
  );
  console.log(
    "Firefox extension integration: short press, movement cancellation, hold and drop, persistent mode, 3 views, duplicate replacement, folder move/delete, atomic backup validation, 350 folders and 1,200 posts, narrow layout and S exit passed",
  );
} catch (e) {
  console.error(e);
  if (driver) {
    try {
      await writeFile(
        "test-results/failure.png",
        await driver.takeScreenshot(),
        "base64",
      );
    } catch {}
  }
  process.exitCode = 1;
} finally {
  if (driver) await driver.quit();
  server.close();
  await rm(temp, { recursive: true, force: true });
}
