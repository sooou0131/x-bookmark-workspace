import { firefox } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";

const fixture = (await readFile("tests/fixture.html", "utf8")).replace("</body>", `
<div id="native-dock" style="position:fixed;right:20px;bottom:12px;display:grid;gap:12px">
  <button aria-label="Grok" style="width:54px;height:54px;border:1px solid #cfd9de;border-radius:16px;background:white;color:#0f1419;font:14px Arial">Grok</button>
  <button aria-label="チャット" style="width:54px;height:54px;border:1px solid #cfd9de;border-radius:16px;background:white;color:#0f1419"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20l1-4a8 8 0 1 1 4 4z"/></svg></button>
</div></body>`);
const server = createServer((_req, res) => { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(fixture); });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
await mkdir("test-results/toggle", { recursive: true });
const browser = await firefox.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const url = `http://127.0.0.1:${server.address().port}`;
  async function load(p) {
    await p.addInitScript({ path: "tests/gm-stub.js" });
    await p.goto(url);
    await p.addScriptTag({ path: "dist-userscript/x-bookmark-workspace.user.js" });
    await p.waitForFunction(() => document.querySelector("#xbw-root")?.dataset.enabled !== undefined);
  }
  await load(page);
  const toggle = page.locator("#xbw-root .workspace-toggle");
  const enabled = () => toggle.getAttribute("aria-pressed");
  const snapshot = () => page.evaluate(async () => (await __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" })).data);
  const shortcut = async () => { await page.keyboard.down("Alt"); await page.keyboard.press("Digit1"); await page.keyboard.up("Alt"); };
  assert.equal(await enabled(), "true");
  const dock = await page.locator("#native-dock").boundingBox();
  const control = await toggle.boundingBox();
  assert.equal(control.width, 54);
  assert.equal(control.x, dock.x);
  assert.equal(dock.y - control.y - control.height, 12);
  await page.screenshot({ path: "test-results/toggle/on.png", clip: { x: 1260, y: 656, width: 180, height: 244 } });
  await page.evaluate(() => __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "savePost", folderId: "starter", post: { url: "https://x.com/test/status/777", text: "保存済みデータの保持確認" } }));
  const before = await snapshot();
  await shortcut();
  assert.equal(await enabled(), "false");
  await page.waitForFunction(() => localStorage.getItem("gm:x-bookmark-workspace.enabled") === "false");
  await page.reload();
  await page.addScriptTag({ path: "dist-userscript/x-bookmark-workspace.user.js" });
  await page.waitForFunction(() => document.querySelector("#xbw-root")?.dataset.enabled === "false");
  await page.evaluate(() => {
    window.offClicks = [];
    document.addEventListener("click", (e) => window.offClicks.push(e.defaultPrevented));
  });
  const text = page.locator('article [data-testid="tweetText"]').first();
  const r = await text.boundingBox();
  await page.mouse.move(r.x + 40, r.y + 8);
  await page.mouse.down();
  await page.waitForTimeout(2100);
  await page.mouse.up();
  assert.equal(await page.locator("#xbw-root .active").count(), 0, "off ignores a full long press");
  assert.equal(await page.evaluate(() => window.offClicks.at(-1)), false, "off passes page clicks through");
  assert.deepEqual(await snapshot(), before, "switch does not rewrite bookmarks/settings");
  await page.screenshot({ path: "test-results/toggle/off.png", clip: { x: 1260, y: 656, width: 180, height: 244 } });
  await toggle.click();
  assert.equal(await enabled(), "true");
  await page.evaluate(() => __testMenuCommands["新規フォルダを作成"]());
  await page.locator("#xbw-root #new-folder").fill("入力中の名前");
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit1", key: "¡", altKey: true, bubbles: true, cancelable: true })));
  assert.equal(await enabled(), "false", "Mac Option character uses physical code");
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).filter), "none", "off clears blur immediately");
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit1", key: "¡", altKey: true, repeat: true, bubbles: true, cancelable: true })));
  assert.equal(await enabled(), "false", "key repeat does not toggle again");
  await toggle.click();
  await page.evaluate(() => __testMenuCommands["新規フォルダを作成"]());
  assert.equal(await page.locator("#new-folder").inputValue(), "入力中の名前", "non-modal draft survives a pause");
  await page.getByRole("button", { name: "キャンセル", exact: true }).click();
  const ids = await page.evaluate(async () => {
    const ids = [];
    for (let i = 0; i < 8; i++) {
      const r = await __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "createFolder", folder: { name: `資料 ${i + 1}`, size: i === 7 ? 300 : 100, position: { x: i === 7 ? 1 : .04, y: i === 7 ? .5 : i / 8 } } });
      ids.push(r.data.id);
    }
    return ids;
  });
  await page.waitForFunction(() => document.querySelector("#xbw-root").shadowRoot.querySelectorAll(".free-stage [data-folder]").length === 9);
  for (const width of [1440, 820, 640]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(220);
    const collision = await page.evaluate(() => {
      const root = document.querySelector("#xbw-root").shadowRoot;
      const panel = root.querySelector(".shelf").getBoundingClientRect();
      return [...root.querySelectorAll(".free-stage [data-folder]")].some((e) => e.getBoundingClientRect().right > panel.left - 8);
    });
    assert.equal(collision, false, `folders stay outside panel at ${width}px`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(220);
  await page.screenshot({ path: "test-results/toggle/panel-clearance.png" });
  const rightFolder = page.locator(`#xbw-root .free-stage [data-folder="${ids.at(-1)}"]`);
  await rightFolder.click();
  await page.locator("#folder-dialog[open]").waitFor();
  await shortcut();
  assert.equal(await enabled(), "false");
  assert.equal(await page.locator("#folder-dialog[open]").count(), 0, "shortcut also closes modal");
  await toggle.click();
  const other = await context.newPage();
  await load(other);
  await toggle.click();
  await other.waitForFunction(() => document.querySelector("#xbw-root").dataset.enabled === "false");
  await page.setViewportSize({ width: 320, height: 780 });
  await page.waitForTimeout(220);
  const mobile = await toggle.boundingBox();
  assert.ok(mobile.x >= 0 && mobile.x + mobile.width <= 320);
  await page.screenshot({ path: "test-results/toggle/mobile.png", clip: { x: 140, y: 536, width: 180, height: 244 } });
  assert.deepEqual(errors, []);
  console.log("Firefox: keyboard/click toggle, Option character, repeat guard, persisted off state, cross-tab sync, passive off clicks, immediate blur/modal dismissal, preserved data/draft, dock alignment, 320px and panel collision checks passed.");
} finally { await browser.close(); server.close(); }
