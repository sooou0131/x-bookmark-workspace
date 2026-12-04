import { firefox } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const fixture = await readFile("tests/fixture.html");
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(fixture);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
await mkdir("test-results", { recursive: true });
let browser;
try {
  browser = await firefox.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript({ path: "tests/gm-stub.js" });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(() => {
    const getValue = GM.getValue;
    GM.getValue = (key, fallback) => {
      if (key !== "x-bookmark-workspace.v1") return getValue(key, fallback);
      GM.getValue = getValue;
      throw new Error("Test: initial storage read failed");
    };
  });
  await page.addScriptTag({
    path: "dist-userscript/x-bookmark-workspace.user.js",
  });
  await page.waitForFunction(() =>
    document.querySelector("#xbw-root")?.shadowRoot.querySelector(".instruction")
      ?.textContent.includes("読み込めませんでした"),
  );
  await page.evaluate(() => window.__testMenuCommands["新規フォルダを作成"]());
  await page.locator("#xbw-root .active #new-folder").waitFor();
  await page.getByRole("button", { name: "キャンセル" }).click();
  await page.keyboard.press("s");
  const empty = {
    format: "x-bookmark-workspace",
    version: 1,
    folders: [],
    posts: [],
    settings: {},
  };
  const reset = await page.evaluate(
    (backup) =>
      __xbwBrowser.runtime.sendMessage({
        channel: "xbw",
        type: "restoreBackup",
        backup,
      }),
    empty,
  );
  assert.equal(reset.ok, true);
  await page.waitForFunction(() =>
    document
      .querySelector("#xbw-root")
      .shadowRoot.querySelector(".instruction")
      .textContent.includes("まず保存先"),
  );
  const post = page.locator('article [data-testid="tweetText"]').first();
  const postRect = await post.boundingBox();
  const start = {
    x: postRect.x + postRect.width * 0.4,
    y: postRect.y + postRect.height / 2,
  };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.waitForTimeout(2200);
  await page.mouse.up();
  assert.equal(
    await page.locator("#xbw-root .active").count(),
    1,
    "mode starts with zero folders",
  );
  const create = page.getByRole("button", { name: "新規フォルダを作成" });
  await create.waitFor({ state: "visible" });
  await page.screenshot({ path: "test-results/folder-first.png" });
  await create.click();
  await page.locator("#xbw-root #new-folder").waitFor();
  await page.getByRole("button", { name: "キャンセル" }).click();
  assert.equal(
    await page.locator("#xbw-root .new-form").count(),
    0,
    "creation can be cancelled",
  );
  await create.click();
  const name = page.locator("#xbw-root #new-folder");
  await name.press("s");
  assert.equal(
    await page.locator("#xbw-root .active").count(),
    1,
    "typing S does not close mode",
  );
  await name.fill("最初のフォルダ");
  await page.locator("#xbw-root #new-folder-color").evaluate((input) => {
    input.value = "#ce7f83";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.screenshot({ path: "test-results/folder-form.png" });
  await page.evaluate(() => {
    const setValue = GM.setValue;
    GM.setValue = () => {
      GM.setValue = setValue;
      throw new Error("Test: folder write failed");
    };
  });
  await page.getByRole("button", { name: "作成", exact: true }).click();
  await page.getByText("フォルダを作成できませんでした。もう一度お試しください").waitFor();
  assert.equal(await name.inputValue(), "最初のフォルダ", "failed write keeps the draft");
  assert.equal(await page.locator("#xbw-root .count").textContent(), "0フォルダ");
  await page.getByRole("button", { name: "作成", exact: true }).click();
  await page.waitForFunction(() =>
    Array.from(
      document
        .querySelector("#xbw-root")
        .shadowRoot.querySelectorAll(".free-stage [data-folder]"),
    ).some((el) => el.textContent.includes("最初のフォルダ")),
  );
  let state = (
    await page.evaluate(() =>
      __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
    )
  ).data;
  assert.equal(state.folders.length, 1);
  assert.equal(state.folders[0].name, "最初のフォルダ");
  assert.equal(state.folders[0].color, "#ce7f83");
  assert.equal(
    await page.locator("#xbw-root .active").count(),
    1,
    "folder creation keeps mode open",
  );
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const folder = page.locator("#xbw-root .free-stage [data-folder]").first();
  const target = await folder.boundingBox();
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await page.waitForFunction(async () => {
    const r = await __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "snapshot",
    });
    return r.data.posts.length === 1;
  });
  state = (
    await page.evaluate(() =>
      __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
    )
  ).data;
  assert.equal(
    state.posts[0].folderId,
    state.folders[0].id,
    "post saved in newly created folder",
  );
  assert.equal(
    await page.locator("#xbw-root .active").count(),
    1,
    "drop keeps mode open",
  );
  await page.reload();
  await page.addScriptTag({
    path: "dist-userscript/x-bookmark-workspace.user.js",
  });
  await page.locator("#xbw-root .active .shelf").waitFor();
  state = (
    await page.evaluate(() =>
      __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
    )
  ).data;
  assert.equal(state.folders[0].name, "最初のフォルダ");
  assert.equal(state.posts.length, 1);
  assert.deepEqual(errors, []);
  await page.mouse.click(20, 20);
  assert.equal(await page.locator("#xbw-root .active").count(), 0, "blank click exits by default");
  await page.evaluate(() => __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "saveSettings", settings: { exitOnBlankClick: false } }));
  await page.evaluate(() => window.__testMenuCommands["新規フォルダを作成"]());
  await page.locator("#xbw-root .active #new-folder").waitFor();
  await page.getByRole("button", { name: "キャンセル" }).click();
  await page.mouse.click(20, 20);
  assert.equal(await page.locator("#xbw-root .active").count(), 1, "disabled blank click keeps mode active");
  await page.keyboard.press("s");
  assert.equal(await page.locator("#xbw-root .active").count(), 0, "S still exits when blank click is disabled");
  await context.close();
  console.log(
    "First-folder flow passed: menu entry, read and write recovery, empty state, cancel, name/color, drop and persistence.",
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.close();
}
