import { firefox } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const fixture = await readFile("tests/fixture.html");
const server = createServer((_req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(fixture);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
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
  async function load(p) {
    await p.addInitScript({ path: "tests/gm-stub.js" });
    await p.goto(`http://127.0.0.1:${server.address().port}/`);
    await p.addScriptTag({
      path: "dist-userscript/x-bookmark-workspace.user.js",
    });
    await p.locator("#xbw-root .shelf").waitFor();
  }
  await load(page);
  const post = page.locator('article [data-testid="tweetText"]').first();
  const rect = await post.boundingBox();
  const from = { x: rect.x + rect.width * 0.4, y: rect.y + rect.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(2200);
  assert.equal(
    await page.locator("#xbw-root .active").count(),
    1,
    "userscript long press",
  );
  const folder = page.locator("#xbw-root [data-folder]").first();
  const box = await folder.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(500);
  let state = await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
  );
  assert.equal(state.ok, true);
  assert.equal(state.data.posts.length, 1, "userscript drop saved");
  const bodyBox = await folder.locator(".folder-art").boundingBox();
  await page.mouse.move(
    bodyBox.x + bodyBox.width / 2,
    bodyBox.y + bodyBox.height / 2,
  );
  await folder.screenshot({ path: "test-results/folder-icon-only.png" });
  await page.mouse.down();
  await page.mouse.move(720, 610, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(async () => {
    const r = await __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "snapshot",
    });
    return r.data.folders[0].position?.x > 0.3;
  });
  state = await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
  );
  const draggedPosition = state.data.folders[0].position;
  assert.ok(draggedPosition.y > 0.4, "folder can move across the screen");
  assert.equal(await page.locator("#xbw-userscript-manager:visible").count(), 0, "moving a folder does not open it");
  await page.locator('#xbw-root .free-stage [data-folder="starter"]').focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(async (previous) => {
    const result = await __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "snapshot",
    });
    return result.data.folders[0].position.x > previous;
  }, draggedPosition.x);
  state = await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
  );
  const savedPosition = state.data.folders[0].position;
  const attack =
    '<img src=x onerror="window.__xbwXss=1"><script>window.__xbwXss=2</script>';
  const malicious = await page.evaluate(
    async (text) =>
      __xbwBrowser.runtime.sendMessage({
        channel: "xbw",
        type: "savePost",
        folderId: "starter",
        post: {
          url: "https://x.com/test/status/990099",
          text,
          author: "<script>bad</script>",
        },
      }),
    attack,
  );
  assert.equal(malicious.ok, true);
  await page.locator('#xbw-root [data-action="manager"]').first().click();
  await page.locator("#xbw-userscript-manager .post-card").first().waitFor();
  await page.getByText(attack, { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => window.__xbwXss),
    undefined,
    "saved post text must not execute as HTML",
  );
  await page.evaluate(
    (key) =>
      __xbwBrowser.runtime.sendMessage({
        channel: "xbw",
        type: "deletePost",
        key,
      }),
    malicious.data.saved.key,
  );
  await page.waitForFunction(
    () =>
      document
        .querySelector("#xbw-userscript-manager")
        .shadowRoot.querySelectorAll(".post-card").length === 1,
  );
  await page.screenshot({ path: "test-results/userscript-manager.png" });
  const baseFont = await page
    .locator("#xbw-userscript-manager .nav-label")
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "saveSettings",
      settings: { theme: "dark", fontSize: 18 },
    }),
  );
  await page.waitForFunction(
    () =>
      document.querySelector("#xbw-userscript-manager").dataset.theme ===
      "dark",
  );
  const largeFont = await page
    .locator("#xbw-userscript-manager .nav-label")
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(largeFont > baseFont, "font size affects navigation");
  await page.screenshot({ path: "test-results/userscript-dark.png" });
  await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "saveSettings",
      settings: { theme: "system", fontSize: 14 },
    }),
  );
  await page.waitForFunction(
    () =>
      document.querySelector("#xbw-userscript-manager").dataset.theme ===
      "light",
  );
  await page.locator('#xbw-userscript-manager [data-view="icons"]').click();
  await page.locator("#xbw-userscript-manager .posts.icons").waitFor();
  await page
    .locator('#xbw-userscript-manager [data-action="new-folder"]')
    .click();
  await page.locator("#xbw-userscript-manager #folder-name").fill("資料");
  await page
    .locator('#xbw-userscript-manager #folder-form button[type="submit"]')
    .click();
  await page.waitForFunction(
    () =>
      document
        .querySelector("#xbw-userscript-manager")
        .shadowRoot.querySelectorAll(".folder-row").length === 2,
  );
  await page.locator('#xbw-userscript-manager [data-nav="settings"]').click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator('#xbw-userscript-manager [data-action="export"]').click(),
  ]);
  const backupData = JSON.parse(await readFile(await download.path(), "utf8"));
  assert.equal(backupData.posts.length, 1);
  assert.equal(backupData.folders.length, 2);
  await page
    .locator("#xbw-userscript-manager #backup-file")
    .setInputFiles(await download.path());
  await page
    .locator('#xbw-userscript-manager [data-action="confirm-restore"]')
    .click();
  await page.waitForFunction(
    () =>
      !document
        .querySelector("#xbw-userscript-manager")
        .shadowRoot.querySelector(".dialog"),
  );
  await page.locator("#xbw-userscript-manager .vm-close").click();
  await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "updateFolder",
      id: "starter",
      changes: { position: null },
    }),
  );
  const secondRect = await page
    .locator('article [data-testid="tweetText"]')
    .first()
    .boundingBox();
  await page.mouse.move(secondRect.x + 100, secondRect.y + 10);
  await page.mouse.down();
  await page.waitForTimeout(180);
  await page.screenshot({ path: "test-results/userscript-overlay.png" });
  await page.mouse.up();
  await page.evaluate(
    (position) =>
      __xbwBrowser.runtime.sendMessage({
        channel: "xbw",
        type: "updateFolder",
        id: "starter",
        changes: { position },
      }),
    savedPosition,
  );
  await page.reload();
  await page.addScriptTag({
    path: "dist-userscript/x-bookmark-workspace.user.js",
  });
  await page.locator("#xbw-root .active .shelf").waitFor();
  state = await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
  );
  assert.equal(
    state.data.posts.length,
    1,
    "GM storage persisted across reload",
  );
  assert.equal(state.data.folders.length, 2);
  assert.deepEqual(
    state.data.folders[0].position,
    savedPosition,
    "free position persists after reload",
  );
  const second = await context.newPage();
  await load(second);
  const write = (p, offset) =>
    p.evaluate(async (offset) => {
      for (let i = 0; i < 12; i++) {
        const response = await __xbwBrowser.runtime.sendMessage({
          channel: "xbw",
          type: "savePost",
          folderId: "starter",
          post: {
            url: `https://x.com/test/status/${offset + i}`,
            author: "Test",
            text: `post ${offset + i}`,
          },
        });
        if (!response.ok) throw new Error(response.error);
      }
    }, offset);
  await Promise.all([write(page, 40000), write(second, 50000)]);
  state = await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
  );
  assert.equal(
    state.data.posts.length,
    25,
    "concurrent tabs preserve both sets of writes",
  );
  const undoChecks = await page.evaluate(async () => {
    const send = (type, payload = {}) =>
      __xbwBrowser.runtime.sendMessage({ channel: "xbw", type, ...payload });
    const original = (await send("snapshot")).data;
    const item = original.posts.find((p) => p.id === "10001");
    const target = original.folders.find((f) => f.id !== "starter");
    const replaced = await send("savePost", {
      folderId: "starter",
      post: item,
    });
    await send("undoSave", {
      saved: replaced.data.saved,
      previous: replaced.data.previous,
    });
    const moved = await send("movePost", {
      key: item.key,
      folderId: target.id,
    });
    await send("undoMove", { record: moved.data });
    const deleted = await send("deletePost", { key: item.key });
    await send("restorePost", { post: deleted.data });
    return (await send("snapshot")).data;
  });
  assert.equal(
    undoChecks.posts.length,
    25,
    "save, move and delete can be undone",
  );
  assert.ok(
    undoChecks.posts.some((p) => p.id === "10001" && p.folderId === "starter"),
  );
  const originalBackup = (
    await page.evaluate(() =>
      __xbwBrowser.runtime.sendMessage({
        channel: "xbw",
        type: "exportBackup",
      }),
    )
  ).data;
  const now = Date.now();
  const large = {
    format: "x-bookmark-workspace",
    version: 1,
    settings: originalBackup.settings,
    folders: Array.from({ length: 350 }, (_, i) => ({
      id: `f-${i}`,
      name: `フォルダ ${i}`,
      color: "#368dd6",
      createdAt: now,
      updatedAt: now,
      order: i,
    })),
    posts: Array.from({ length: 1200 }, (_, i) => ({
      folderId: `f-${i % 350}`,
      url: `https://x.com/test/status/${100000 + i}`,
      author: "Test",
      text: `Post ${i}`,
      savedAt: now + i,
    })),
  };
  assert.equal(
    (
      await page.evaluate(
        (backup) =>
          __xbwBrowser.runtime.sendMessage({
            channel: "xbw",
            type: "restoreBackup",
            backup,
          }),
        large,
      )
    ).ok,
    true,
  );
  state = await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
  );
  assert.equal(state.data.folders.length, 350);
  assert.equal(state.data.posts.length, 1200);
  const extra = await page.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "savePost",
      folderId: "f-0",
      post: { url: "https://x.com/test/status/300001", text: "extra" },
    }),
  );
  assert.equal(extra.ok, true);
  assert.equal(
    (
      await page.evaluate(
        (backup) =>
          __xbwBrowser.runtime.sendMessage({
            channel: "xbw",
            type: "restoreBackup",
            backup,
          }),
        originalBackup,
      )
    ).ok,
    true,
  );
  await page.keyboard.press("s");
  await page.waitForTimeout(300);
  assert.equal(await page.locator("#xbw-root .active").count(), 0);
  assert.deepEqual(errors, [], "no page errors");
  await context.close();
  const narrowContext = await browser.newContext({
    viewport: { width: 320, height: 800 },
  });
  const narrowPage = await narrowContext.newPage();
  await load(narrowPage);
  await narrowPage.evaluate(() => window.__testMenuCommands["ブックマーク管理を開く"]());
  await narrowPage.locator("#xbw-userscript-manager .app-shell").waitFor();
  await narrowPage.evaluate(async () => {
    await __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "saveSettings",
      settings: { fontSize: 20 },
    });
    await __xbwBrowser.runtime.sendMessage({
      channel: "xbw",
      type: "createFolder",
      folder: {
        name: "非常に長いフォルダ名を繰り返して表示の折り返しを確認する".repeat(
          3,
        ),
      },
    });
  });
  await narrowPage.waitForFunction(
    () =>
      document
        .querySelector("#xbw-userscript-manager")
        .shadowRoot.querySelectorAll(".folder-row").length === 2,
  );
  const widths = await narrowPage.evaluate(() => {
    const host = document.querySelector("#xbw-userscript-manager");
    const shell = host.shadowRoot.querySelector(".app-shell");
    return {
      viewport: innerWidth,
      host: host.clientWidth,
      shell: shell.scrollWidth,
    };
  });
  assert.equal(widths.viewport, 320);
  assert.ok(
    widths.shell <= 320,
    `320px layout overflows: ${JSON.stringify(widths)}`,
  );
  await narrowPage.screenshot({ path: "test-results/userscript-320.png" });
  await narrowPage.locator("#xbw-userscript-manager .vm-close").click();
  await narrowPage.evaluate(() => window.__testMenuCommands["新規フォルダを作成"]());
  await narrowPage.locator("#xbw-root [data-action=cancel-new]").click();
  const lastFolder = narrowPage.locator("#xbw-root .folder-scroll [data-folder]").last();
  const menu = narrowPage.getByRole("menu");
  await lastFolder.click({ button: "right" });
  await menu.waitFor();
  const menuBounds = await menu.boundingBox();
  assert.ok(menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= 320);
  assert.ok(menuBounds.y >= 0 && menuBounds.y + menuBounds.height <= 800);
  await narrowPage.screenshot({ path: "test-results/folder-actions-320.png" });
  await menu.getByRole("menuitem", { name: "名前・色・サイズを変更" }).click();
  const sheet = narrowPage.locator("#xbw-root #folder-dialog");
  const sizeInput = sheet.locator("#folder-size");
  await sizeInput.fill("300");
  const editBounds = await sheet.boundingBox();
  assert.ok(editBounds.x >= 0 && editBounds.x + editBounds.width <= 320);
  await narrowPage.screenshot({ path: "test-results/folder-edit-in-place-320.png" });
  await sheet.locator('button[type="submit"]').click();
  await sheet.waitFor({ state: "hidden" });
  assert.equal((await narrowPage.evaluate(() =>
    __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }),
  )).data.folders[1].size, 300, "larger sizes can be saved from the in-place editor");
  const deleteId = await lastFolder.getAttribute("data-folder");
  const saved = await narrowPage.evaluate((folderId) => __xbwBrowser.runtime.sendMessage({
    channel: "xbw", type: "savePost", folderId,
    post: { url: "https://x.com/test/status/12345", text: "Keep this post" },
  }), deleteId);
  assert.ok(saved.ok);
  await lastFolder.getByText("1件", { exact: true }).waitFor();
  await lastFolder.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "削除…" }).click();
  await sheet.locator('[data-action="delete-folder-inbox"]').click();
  await sheet.waitFor({ state: "hidden" });
  const afterDelete = (await narrowPage.evaluate(() => __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "snapshot" }))).data;
  assert.equal(afterDelete.folders.length, 1);
  assert.equal(afterDelete.posts[0].folderId, "__inbox__", "in-place deletion can preserve saved posts");
  assert.equal(await narrowPage.locator("#xbw-userscript-manager").isVisible(), false);
  await narrowContext.close();
  console.log(
    "Userscript API harness: drag/save, manager, views, folder creation, backup export/restore, reload persistence, free placement, concurrent tabs, 350 folders and 1,200 posts, and S exit passed",
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.close();
}
