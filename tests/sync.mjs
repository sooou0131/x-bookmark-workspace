// End-to-end phone sync: userscript on X uploads an encrypted copy through the
// real Worker code (in-memory KV); the site, served from the Worker origin,
// pairs by QR link and pulls changes. Checks the server only holds ciphertext.
import { firefox } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import worker from "../worker/index.js";

const ORIGIN = "https://x-bookmark-viewer.toumorokosi0131.workers.dev";
const out = "test-results/sync";
await mkdir(out, { recursive: true });
const kv = new Map();
const env = {
  SYNC: {
    async get(key) { return kv.has(key) ? kv.get(key).value : null; },
    async put(key, value, opts) { kv.set(key, { value, metadata: opts?.metadata }); },
    async delete(key) { kv.delete(key); },
  },
  ASSETS: { fetch: () => new Response("assets", { status: 200 }) },
};
async function callWorker({ method, url, headers, body }) {
  const res = await worker.fetch(new Request(url, { method, headers, body: ["GET", "HEAD", "OPTIONS"].includes(method) ? undefined : body }), env);
  return { status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() };
}
const fixture = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main>X fixture</main></body></html>`;
const server = createServer((_q, r) => { r.setHeader("Content-Type", "text/html; charset=utf-8"); r.end(fixture); });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const posts = ["写真のポスト秘密の本文", "二つ目のポスト", "三つ目のポスト"].map((text, i) => ({
  id: String(900 + i), url: `https://x.com/sync/status/${900 + i}`, author: "Sync Test", handle: "@sync", text, folderId: "starter", key: `starter:${900 + i}`, savedAt: Date.parse("2026-11-27T10:00:00Z") - i * 60000,
}));
const backup = { format: "x-bookmark-workspace", version: 1, folders: [{ id: "starter", name: "保存", color: "#368dd6", createdAt: 1, updatedAt: 1 }], posts, settings: {} };

const browser = await firefox.launch({ headless: true });
const errors = [];
try {
  // Mac: X with the userscript. GM.xmlHttpRequest is not bound by CORS, so
  // the stub forwards straight to the Worker, as Violentmonkey would.
  const mac = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await mac.route("https://pbs.twimg.com/**", (r) => r.fulfill({ status: 404 }));
  const page = await mac.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.exposeFunction("__gmXhr", (req) => callWorker(req));
  await page.addInitScript({ path: "tests/gm-stub.js" });
  await page.addInitScript(() => {
    window.GM.xmlHttpRequest = (o) => {
      window.__gmXhr({ method: o.method, url: o.url, headers: o.headers, body: o.data })
        .then((r) => o.onload?.({ status: r.status, responseText: r.body }), () => o.onerror?.());
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate((b) => localStorage.setItem("gm:x-bookmark-workspace.v1", JSON.stringify({ revision: "sync-test", backup: b })), backup);
  await page.addScriptTag({ path: "dist-userscript/x-bookmark-workspace.user.js" });
  await page.waitForFunction(() => window.__testMenuCommands?.["保存したポストを見る"]);
  await page.evaluate(() => __testMenuCommands["保存したポストを見る"]());
  const viewer = page.locator("#xbw-userscript-viewer");
  await viewer.locator(".v-post").first().waitFor();
  await viewer.getByRole("button", { name: "設定", exact: true }).click();
  await viewer.getByRole("button", { name: /同期を始める/ }).click();
  await viewer.locator(".v-qr svg").waitFor();
  const link = await viewer.locator('[data-copy^="https://"][data-copy*="#sync="]').getAttribute("data-copy");
  assert.match(link, /^https:\/\/x-bookmark-viewer\.toumorokosi0131\.workers\.dev\/#sync=[A-Za-z0-9_-]{32}$/);
  await viewer.locator(".v-note").filter({ hasText: "最終アップロード: 午" }).waitFor();
  const dataKey = [...kv.keys()].find((k) => k.startsWith("data:"));
  assert.ok(dataKey, "encrypted copy uploaded");
  const stored = kv.get(dataKey).value;
  assert.ok(!stored.includes("秘密の本文") && !stored.includes("x.com/sync"), "server holds ciphertext only");
  const secret = link.split("#sync=")[1];
  assert.ok(![...kv.keys(), ...[...kv.values()].map((v) => v.value)].some((s) => s.includes(secret)), "secret never reaches the server");
  await viewer.locator(".v-sheet-panel").screenshot({ path: `${out}/01-mac-sync-settings.png` });
  await viewer.getByRole("button", { name: "閉じる", exact: true }).click();

  // Someone with only the ID cannot overwrite or read it.
  const id = dataKey.slice(5);
  assert.equal((await callWorker({ method: "GET", url: `${ORIGIN}/api/sync/${id}`, headers: { "x-sync-token": "0".repeat(64) } })).status, 403);
  assert.equal((await callWorker({ method: "PUT", url: `${ORIGIN}/api/sync/${id}`, headers: { "x-sync-token": "0".repeat(64) }, body: '{"v":1,"iv":"","data":""}' })).status, 403);
  assert.equal((await callWorker({ method: "GET", url: `${ORIGIN}/api/sync/${id}`, headers: {} })).status, 401);

  // Phone: the site is served from the Worker origin, exactly like production.
  // Service workers would fetch the real deployed site and bypass the routes.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: "block" });
  await phone.route("https://pbs.twimg.com/**", (r) => r.fulfill({ status: 404 }));
  await phone.route(`${ORIGIN}/**`, async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.pathname.startsWith("/api/")) {
      const r = await callWorker({ method: req.method(), url: req.url(), headers: await req.allHeaders(), body: req.postData() });
      return route.fulfill({ status: r.status, headers: r.headers, body: r.body });
    }
    const file = join("dist-viewer", url.pathname === "/" ? "index.html" : url.pathname.slice(1));
    try {
      await route.fulfill({ body: await readFile(file), contentType: file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".js") ? "text/javascript" : file.endsWith(".svg") ? "image/svg+xml" : "application/json" });
    } catch { await route.fulfill({ status: 404, body: "" }); }
  });
  const s = await phone.newPage();
  s.on("pageerror", (e) => errors.push(e.message));
  await s.goto(link);
  await s.locator(".v-post").first().waitFor();
  assert.equal(await s.locator(".v-post").count(), 3, "paired phone shows the synced posts");
  assert.equal(new URL(s.url()).hash, "", "secret removed from the address bar");
  await s.screenshot({ path: `${out}/02-phone-synced.png` });

  // A change on the Mac is uploaded automatically and reaches the phone.
  const before = kv.get(dataKey).metadata.at;
  await page.evaluate(() => __xbwBrowser.runtime.sendMessage({ channel: "xbw", type: "deletePost", key: "starter:902" }));
  const deadline = Date.now() + 20000;
  while (kv.get(dataKey).metadata.at === before && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
  assert.notEqual(kv.get(dataKey).metadata.at, before, "automatic upload after a change");
  await s.reload();
  await s.waitForFunction(() => document.querySelectorAll(".v-post").length === 2, null, { timeout: 10000 });
  await s.getByRole("button", { name: "設定", exact: true }).click();
  await s.getByText("同期中 · 最終確認", { exact: false }).waitFor();
  await s.screenshot({ path: `${out}/03-phone-sync-settings.png` });
  await s.getByRole("button", { name: "今すぐ更新" }).click();
  await s.getByText("最新の内容を確認しました").waitFor();

  // Stopping sync on the Mac deletes the cloud copy.
  await viewer.getByRole("button", { name: "設定", exact: true }).click();
  page.once("dialog", (d) => d.accept());
  await viewer.getByRole("button", { name: /同期を止める/ }).click();
  await viewer.getByRole("button", { name: /同期を始める/ }).waitFor();
  assert.equal(kv.size, 0, "cloud copy deleted");
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log("PASS: encrypted upload, QR pairing link, ciphertext-only storage, token protection, phone pairing + hash removal, automatic upload after a change, phone refresh, unpair deletes cloud copy.");
} finally { await browser.close(); server.close(); }
