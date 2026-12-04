// Phone sync inside the official Violentmonkey content sandbox (Firefox Xray
// wrappers), which the plain-page tests cannot reproduce. The sync endpoint is
// the real Worker code on a local server with in-memory KV.
//   XBW_VM_XPI=<violentmonkey.xpi> XBW_GECKODRIVER=<geckodriver> node tests/sync-violentmonkey.mjs
import { Builder } from "selenium-webdriver";
import firefox from "selenium-webdriver/firefox.js";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { deriveSync, decryptBackup } from "../src/shared/sync.js";

const xpi = process.env.XBW_VM_XPI || "/tmp/xbw-violentmonkey.xpi";
const gecko = process.env.XBW_GECKODRIVER || path.resolve("node_modules/.bin/geckodriver");
const vmDir = await mkdtemp(path.join(tmpdir(), "xbw-vm-addon-"));
const profile = await mkdtemp(path.join(tmpdir(), "xbw-vm-profile-"));
execFileSync("unzip", ["-q", xpi, "-d", vmDir]);
const manifest = JSON.parse(await readFile(path.join(vmDir, "manifest.json"), "utf8"));
manifest.background.scripts.push("xbw-test-launch.js");
manifest.content_scripts.push({ matches: ["http://127.0.0.1/*"], js: ["xbw-test-bridge.js"], run_at: "document_idle" });
await writeFile(path.join(vmDir, "manifest.json"), JSON.stringify(manifest));

const kv = new Map();
const env = {
  SYNC: {
    async get(key) { return kv.get(key)?.value ?? null; },
    async put(key, value, opts) { kv.set(key, { value, metadata: opts?.metadata }); },
    async delete(key) { kv.delete(key); },
  },
  ASSETS: { fetch: () => new Response("") },
};
const server = createServer(async (req, res) => {
  if (req.url.startsWith("/api/")) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await worker.fetch(new Request(`http://127.0.0.1${req.url}`, {
      method: req.method, headers: req.headers, body: ["GET", "OPTIONS", "DELETE"].includes(req.method) ? undefined : Buffer.concat(chunks),
    }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
    return;
  }
  res.setHeader("content-type", "text/html");
  res.setHeader("content-security-policy", "script-src 'self'; object-src 'none'; connect-src 'self'");
  res.end("<!doctype html><html><body>Local X fixture</body></html>");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

let source = (await readFile("dist-userscript/x-bookmark-workspace.user.js", "utf8"))
  .replace("// @noframes", "// @grant        GM_info\n// @noframes")
  .replace("// @match        https://x.com/*", "// @match        https://x.com/*\n// @match        http://127.0.0.1/*")
  .replace("// @connect      x-bookmark-viewer.toumorokosi0131.workers.dev", "// @connect      127.0.0.1")
  .replaceAll("https://x-bookmark-viewer.toumorokosi0131.workers.dev", origin);
source += `
document.documentElement.dataset.xbwTestWorld = GM_info.injectInto;
(async () => {
  const send = async (type, payload = {}) => {
    const r = await globalThis.__xbwBrowser.runtime.sendMessage({ channel: "xbw", type, ...payload });
    if (!r.ok) throw Error(r.error);
    return r.data;
  };
  for (const i of [1, 2, 3]) await send("savePost", { folderId: "starter", post: { url: "https://x.com/vm/status/77" + i, author: "VM sync", text: "秘密の本文 " + i } });
  location.hash = "xbw-viewer";
  const wait = async (fn) => { for (let i = 0; i < 600; i++) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw Error("timeout"); };
  const root = await wait(() => document.querySelector("#xbw-userscript-viewer")?.shadowRoot);
  (await wait(() => root.querySelector('[data-act="settings"]'))).click();
  const started = Date.now();
  (await wait(() => root.querySelector('[data-act="sync-enable"]'))).click();
  document.documentElement.dataset.xbwSyncClicked = "yes";
  // Node polls the result through the page; a change follows once uploaded.
  await wait(() => document.documentElement.dataset.xbwSyncResult);
  const result = document.documentElement.dataset.xbwSyncResult;
  if (result !== "ok") return;
  // A later change is uploaded automatically.
  await send("deletePost", { key: "starter:773" });
  document.documentElement.dataset.xbwSyncChanged = "yes";
})().catch((error) => { document.documentElement.dataset.xbwSyncResult = "error:" + String(error); });
`;
await writeFile(path.join(vmDir, "xbw-test-launch.js"), `browser.storage.onChanged.addListener((changes, area) => {
  const phase = changes.xbwTestInstall?.newValue;
  if (area === 'local' && phase) browser.tabs.create({url: browser.runtime.getURL('xbw-test-loader.html#' + phase), active: false});
});`);
await writeFile(path.join(vmDir, "xbw-test-bridge.js"), `const root = document.documentElement;
const phase = new URL(location.href).searchParams.get('xbw-test-install');
if (phase) {
  browser.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.xbwTestResult) root.dataset.xbwTestResult = changes.xbwTestResult.newValue; });
  browser.storage.local.set({xbwTestInstall: phase});
}`);
await writeFile(path.join(vmDir, "xbw-test-loader.html"), '<html><head><script src="xbw-test-loader.js" defer></script></head><body></body></html>');
await writeFile(path.join(vmDir, "xbw-test-loader.js"), `browser.runtime.sendMessage({cmd: 'ParseScript', data: {code: ${JSON.stringify(source)}}}).then(
  () => browser.storage.local.set({xbwTestResult: 'ok'}), (e) => browser.storage.local.set({xbwTestResult: String(e)})).then(() => window.close());`);

let driver;
try {
  const options = new firefox.Options().setBinary("/Applications/Firefox.app/Contents/MacOS/firefox").addArguments("-headless", "-profile", profile);
  driver = await new Builder().forBrowser("firefox").setFirefoxOptions(options).setFirefoxService(new firefox.ServiceBuilder(gecko)).build();
  await driver.manage().window().setRect({ width: 1280, height: 900 });
  await driver.installAddon(vmDir, true);
  await driver.get(`${origin}/?xbw-test-install=1`);
  await driver.wait(() => driver.executeScript("return document.documentElement.dataset.xbwTestResult"), 15000);
  await driver.get(`${origin}/`);
  const readStatus = () => driver.executeScript(`const r = document.querySelector("#xbw-userscript-viewer")?.shadowRoot;
    if (!r) return "";
    const err = r.querySelector(".v-error")?.textContent;
    if (err) return "error:" + err;
    const note = [...r.querySelectorAll(".v-note")].map((n) => n.textContent).find((t) => t.startsWith("最終アップロード"));
    return note && !/まだ|同期中/.test(note) ? "ok" : "";`);
  const started = Date.now();
  await driver.wait(async () => (await readStatus()) || (await driver.executeScript("return document.documentElement.dataset.xbwSyncResult")), 90000);
  const result = (await readStatus()) || await driver.executeScript("return document.documentElement.dataset.xbwSyncResult");
  console.log("upload finished after", Date.now() - started, "ms");
  await driver.executeScript(`document.documentElement.dataset.xbwSyncLink = document.querySelector("#xbw-userscript-viewer").shadowRoot.querySelector('[data-copy*="#sync="]')?.dataset.copy || ""; document.documentElement.dataset.xbwSyncResult = arguments[0];`, result);
  await mkdir("test-results/sync", { recursive: true });
  await writeFile("test-results/sync/violentmonkey-sync.png", await driver.takeScreenshot(), "base64");
  assert.equal(await driver.executeScript("return document.documentElement.dataset.xbwTestWorld"), "content");
  assert.equal(result, "ok", `upload inside Violentmonkey: ${result}`);
  const link = await driver.executeScript("return document.documentElement.dataset.xbwSyncLink");
  const secret = link.split("#sync=")[1];
  const { id, key } = await deriveSync(secret);
  const stored = kv.get(`data:${id}`);
  assert.ok(stored && !stored.value.includes("秘密の本文"), "ciphertext stored");
  const first = await decryptBackup(stored.value, key);
  assert.equal(first.backup.posts.length, 3, "decrypts to the saved posts");
  const before = stored.metadata.at;
  await driver.wait(() => driver.executeScript("return document.documentElement.dataset.xbwSyncChanged"), 10000);
  await driver.wait(async () => kv.get(`data:${id}`).metadata.at !== before, 20000);
  assert.equal((await decryptBackup(kv.get(`data:${id}`).value, key)).backup.posts.length, 2, "automatic upload after a change");
  console.log("PASS: actual Violentmonkey content sandbox: encrypt + upload via GM.xmlHttpRequest, decryptable ciphertext, automatic re-upload after a change.");
} finally {
  if (driver) await driver.quit();
  server.close();
  await rm(vmDir, { recursive: true, force: true });
  await rm(profile, { recursive: true, force: true });
}
