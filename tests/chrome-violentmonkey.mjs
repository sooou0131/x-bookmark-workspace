// Chrome: the official Violentmonkey from the Chrome Web Store (Manifest V3,
// chrome.userScripts) in Chromium, used the way a Chrome user would:
//   1. turn on "Allow user scripts" on Violentmonkey's details page,
//   2. open the .user.js link and press Install on Violentmonkey's page,
//   3. use X: save posts, open the viewer, start phone sync (encrypted upload
//      through GM.xmlHttpRequest), and play a video with a separate audio track.
// The sync endpoint is the real Worker code with in-memory KV; X's CDN is
// served from local fixtures. Not live X.
//   XBW_VM_CRX=<violentmonkey .crx> node tests/chrome-violentmonkey.mjs
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import worker from "../worker/index.js";
import { deriveSync, decryptBackup } from "../src/shared/sync.js";

const crx = process.env.XBW_VM_CRX || "/tmp/xbw-violentmonkey.crx";
const out = "test-results/chrome";
await mkdir(out, { recursive: true });
const vmDir = await mkdtemp(path.join(tmpdir(), "xbw-chrome-vm-"));
const profile = await mkdtemp(path.join(tmpdir(), "xbw-chrome-profile-"));
// A .crx is a zip with a signed header; unzip extracts it with a warning.
try { execFileSync("unzip", ["-q", "-o", crx, "-d", vmDir], { stdio: "ignore" }); } catch { /* header warning */ }
await rm(path.join(vmDir, "_metadata"), { recursive: true, force: true }); // Web Store signature, not loadable unpacked
const vmVersion = JSON.parse(await readFile(path.join(vmDir, "manifest.json"), "utf8")).version;

const kv = new Map();
const env = {
  SYNC: {
    async get(key) { return kv.get(key)?.value ?? null; },
    async put(key, value, opts) { kv.set(key, { value, metadata: opts?.metadata }); },
    async delete(key) { kv.delete(key); },
  },
  ASSETS: { fetch: () => new Response("") },
};
let source = "";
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
  if (req.url === "/x-bookmark-workspace.user.js") {
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end(source);
    return;
  }
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("content-security-policy", "script-src 'self'; object-src 'none'; connect-src 'self'");
  res.end("<!doctype html><html><body>Local X fixture</body></html>");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

// The released script, only pointed at the local fixture and sync server.
source = (await readFile("dist-userscript/x-bookmark-workspace.user.js", "utf8"))
  .replace("// @noframes", "// @grant        GM_info\n// @noframes")
  .replace("// @match        https://x.com/*", "// @match        https://x.com/*\n// @match        http://127.0.0.1/*")
  .replace("// @connect      x-bookmark-viewer.toumorokosi0131.workers.dev", "// @connect      127.0.0.1")
  .replaceAll("https://x-bookmark-viewer.toumorokosi0131.workers.dev", origin);
source += `
document.documentElement.dataset.xbwTestWorld = GM_info.injectInto;
document.documentElement.dataset.xbwTestVersion = GM_info.script.version;
const xbwTestSend = async (type, payload = {}) => {
  const r = await globalThis.__xbwBrowser.runtime.sendMessage({ channel: "xbw", type, ...payload });
  if (!r.ok) throw Error(r.error);
  return r.data;
};
// The page asks for a change through a DOM event (events cross worlds).
document.addEventListener("xbw-test-delete", () => {
  xbwTestSend("deletePost", { key: "starter:773" }).then(() => { document.documentElement.dataset.xbwTestDeleted = "yes"; });
});
(async () => {
  if (location.hash) return;
  for (const i of [1, 2, 3]) await xbwTestSend("savePost", { folderId: "starter", post: { url: "https://x.com/vm/status/77" + i, author: "Chrome sync", text: "秘密の本文 " + i } });
  await xbwTestSend("savePost", { folderId: "starter", post: { url: "https://x.com/vm/status/780", author: "Chrome video", text: "音声トラックが別の動画",
    media: [{ type: "video", poster: "https://pbs.twimg.com/ext_tw_video_thumb/780/pu/img/p.jpg", sources: [{ url: "https://video.twimg.com/ext_tw_video/780/pu/pl/master780.m3u8" }] }] } });
  document.documentElement.dataset.xbwTestSaved = "yes";
})().catch((error) => { document.documentElement.dataset.xbwTestSaved = "error:" + String(error); });
`;

const master = `#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-64000",AUTOSELECT=YES,DEFAULT=YES,URI="/ext_tw_video/780/pu/pl/mp4a/64000/a.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=320x180,AUDIO="audio-64000"
/ext_tw_video/780/pu/pl/avc1/320x180/v320.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360,AUDIO="audio-64000"
/ext_tw_video/780/pu/pl/avc1/640x360/v640.m3u8
`;
const context = await chromium.launchPersistentContext(profile, {
  channel: "chromium", headless: true, locale: "ja-JP", viewport: { width: 1280, height: 900 },
  args: [`--disable-extensions-except=${vmDir}`, `--load-extension=${vmDir}`, "--lang=ja", "--autoplay-policy=no-user-gesture-required"],
});
const errors = [];
try {
  await context.route("https://pbs.twimg.com/**", (r) => r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#496f78"/></svg>' }));
  await context.route("https://video.twimg.com/**", async (route) => {
    const headers = { "access-control-allow-origin": "*" };
    const name = path.basename(new URL(route.request().url()).pathname);
    if (name === "master780.m3u8") return route.fulfill({ headers, contentType: "application/vnd.apple.mpegurl", body: master });
    try {
      const body = await readFile(`tests/media-fixtures/demuxed/${name}`);
      return route.fulfill({ headers, contentType: name.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp4", body });
    } catch { return route.fulfill({ status: 404, headers, body: "" }); }
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker");
  const id = new URL(sw.url()).host;
  const page = context.pages()[0] || await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));

  // 1. "Allow user scripts" (Chrome 138+), as the guide tells users to do.
  await page.goto(`chrome://extensions/?id=${id}`);
  const toggle = page.locator("extensions-toggle-row#allow-user-scripts");
  await toggle.click();
  assert.equal(await toggle.locator("cr-toggle").evaluate((t) => t.checked), true, "allow user scripts is on");
  await page.screenshot({ path: `${out}/01-allow-user-scripts.png` });

  // 2. Install from the link: Violentmonkey opens its own install page.
  await page.goto(`${origin}/x-bookmark-workspace.user.js`).catch(() => {});
  await page.waitForURL(/\/confirm\/index\.html/, { timeout: 15000 });
  const install = page.getByRole("button", { name: /^インストール/ });
  await install.waitFor();
  await page.screenshot({ path: `${out}/02-install-page.png` });
  await install.click();
  // Leaving the page before this message appears cancels the install.
  await page.getByText("スクリプトがインストールされました").waitFor({ timeout: 30000 });

  // 3. X with the script. A tab loaded in the same instant as the install is
  // not covered yet, so (as the guide says) X is opened again afterwards.
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.waitForTimeout(1000);
    await page.goto(`${origin}/`);
    if (await page.waitForFunction(() => document.documentElement.dataset.xbwTestWorld, null, { timeout: 5000 }).then(() => true, () => false)) break;
  }
  await page.waitForFunction(() => document.documentElement.dataset.xbwTestSaved, null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.xbwTestSaved), "yes", "posts saved through the script");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.xbwTestWorld), "content", "runs in Violentmonkey's content world");
  assert.equal(await page.evaluate(() => typeof window.__xbwBrowser), "undefined", "script internals are not visible to the page");

  await page.evaluate(() => { location.hash = "xbw-viewer"; });
  const viewer = page.locator("#xbw-userscript-viewer");
  await viewer.locator(".v-post").first().waitFor({ timeout: 15000 });
  assert.equal(await viewer.locator(".v-post").count(), 4, "viewer lists the saved posts");
  await page.screenshot({ path: `${out}/03-viewer.png` });

  // Phone sync: encrypt + upload inside the userscript world.
  await viewer.locator('[data-act="settings"]').click();
  await viewer.locator('[data-act="sync-enable"]').click();
  const status = async () => page.evaluate(() => {
    const r = document.querySelector("#xbw-userscript-viewer")?.shadowRoot;
    const err = r?.querySelector(".v-error")?.textContent;
    if (err) return "error:" + err;
    const note = [...(r?.querySelectorAll(".v-note") || [])].map((n) => n.textContent).find((t) => t.startsWith("最終アップロード"));
    return note && !/まだ|同期中/.test(note) ? "ok" : "";
  });
  const started = Date.now();
  let result = "";
  while (!result && Date.now() - started < 60000) { result = await status(); if (!result) await page.waitForTimeout(200); }
  assert.equal(result, "ok", `upload from Chrome: ${result || "timeout"}`);
  await viewer.locator(".v-qr svg").waitFor();
  await viewer.locator(".v-sheet-panel").screenshot({ path: `${out}/04-sync-settings.png` });
  const link = await viewer.locator('[data-copy*="#sync="]').first().getAttribute("data-copy");
  const { id: syncId, key } = await deriveSync(link.split("#sync=")[1]);
  const stored = kv.get(`data:${syncId}`);
  assert.ok(stored && !stored.value.includes("秘密の本文"), "server holds ciphertext only");
  assert.equal((await decryptBackup(stored.value, key)).backup.posts.length, 4, "ciphertext decrypts to the saved posts");
  const before = stored.metadata.at;
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("xbw-test-delete")));
  await page.waitForFunction(() => document.documentElement.dataset.xbwTestDeleted, null, { timeout: 10000 });
  const deadline = Date.now() + 30000;
  while (kv.get(`data:${syncId}`).metadata.at === before && Date.now() < deadline) await page.waitForTimeout(250);
  assert.equal((await decryptBackup(kv.get(`data:${syncId}`).value, key)).backup.posts.length, 3, "automatic upload after a change");
  await viewer.getByRole("button", { name: "閉じる", exact: true }).click();

  // Video with a separate audio track, custom controls.
  await viewer.locator(".xbw-media-tile").first().click();
  const video = viewer.locator("video.xbw-player-video");
  await video.waitFor({ timeout: 15000 });
  await page.waitForFunction(() => {
    const v = document.querySelector("#xbw-userscript-viewer").shadowRoot.querySelector("video.xbw-player-video");
    return v && v.currentTime > 0.5;
  }, null, { timeout: 20000 });
  const media = () => video.evaluate((v) => ({ muted: v.muted, audio: v.webkitAudioDecodedByteCount, width: v.videoWidth, rate: v.playbackRate }));
  const playing = await media();
  assert.ok(playing.audio > 0, "audio track is decoded (sound plays)");
  assert.ok(playing.width > 0, "video track is decoded");
  await viewer.locator(".xbw-player-row [data-player=mute]").click();
  assert.equal((await media()).muted, !playing.muted, "mute button");
  await viewer.locator("[data-player=menu]").click();
  await viewer.locator("[data-menu=quality]").click();
  const menu = await viewer.locator(".xbw-player-menu").textContent();
  assert.ok(menu.includes("360p") && menu.includes("180p"), `quality menu lists both levels: ${menu}`);
  await viewer.locator('[data-quality="0"]').click();
  await viewer.locator("[data-player=menu]").click();
  await viewer.locator("[data-menu=rate]").click();
  await viewer.locator('[data-rate="1.5"]').click();
  assert.equal((await media()).rate, 1.5, "speed menu");
  await page.screenshot({ path: `${out}/05-video.png` });
  assert.deepEqual(errors, [], errors.join("\n"));
  console.log(`PASS: Chromium ${context.browser()?.version() || ""} + Violentmonkey ${vmVersion} (Chrome Web Store, MV3): allow-user-scripts toggle, install from .user.js link, content world, save, viewer, encrypted upload via GM.xmlHttpRequest, automatic re-upload, video with separate audio track, mute/quality/speed.`);
} finally {
  await context.close();
  server.close();
  await rm(vmDir, { recursive: true, force: true });
  await rm(profile, { recursive: true, force: true });
}
