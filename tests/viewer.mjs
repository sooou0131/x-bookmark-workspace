// Viewer + custom player test: X-style demuxed HLS (separate audio track),
// quality/speed/mute controls, live viewer on X, and the standalone site.
import { firefox } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import assert from "node:assert/strict";

const out = "test-results/viewer";
await mkdir(out, { recursive: true });
const fixture = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;background:#fff;font:15px Arial}</style></head><body><main><p>X fixture</p></main></body></html>`;
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  if (path.startsWith("/viewer/")) {
    const file = join("dist-viewer", path.slice(8) || "index.html");
    try {
      const type = file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".js") ? "text/javascript" : file.endsWith(".svg") ? "image/svg+xml" : "application/json";
      res.setHeader("Content-Type", type); res.end(await readFile(file)); return;
    } catch { res.statusCode = 404; res.end(); return; }
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(fixture);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const V = "https://video.twimg.com/ext_tw_video";
const master = `#EXTM3U
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-64000",AUTOSELECT=YES,DEFAULT=YES,URI="/ext_tw_video/700/pu/pl/mp4a/64000/a.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=200000,RESOLUTION=320x180,AUDIO="audio-64000"
/ext_tw_video/700/pu/pl/avc1/320x180/v320.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360,AUDIO="audio-64000"
/ext_tw_video/700/pu/pl/avc1/640x360/v640.m3u8
`;
const posts = [
  { id: "1", folderId: "starter", text: "写真のポスト @someone #ハッシュタグ https://example.com/page", media: [{ type: "photo", url: "https://pbs.twimg.com/media/photo1.jpg?name=small" }], postedAt: "2026-11-20T06:14:00.000Z" },
  { id: "1", folderId: "art", text: "写真のポスト @someone #ハッシュタグ https://example.com/page", media: [{ type: "photo", url: "https://pbs.twimg.com/media/photo1.jpg?name=small" }], postedAt: "2026-11-20T06:14:00.000Z" },
  { id: "2", folderId: "art", text: "4枚の画像", media: [2, 3, 4, 5].map((i) => ({ type: "photo", url: `https://pbs.twimg.com/media/photo${i}.jpg?name=small` })), postedAt: "2026-10-01T00:00:00.000Z" },
  { id: "700", folderId: "starter", text: "音声トラックが別の動画", media: [{ type: "video", poster: "https://pbs.twimg.com/ext_tw_video_thumb/700/pu/img/p.jpg", sources: [{ url: `${V}/700/pu/pl/master700.m3u8` }] }], postedAt: "2026-11-27T00:00:00.000Z" },
  { id: "701", folderId: "starter", text: "マスターなしの古い保存", media: [{ type: "video", poster: "https://pbs.twimg.com/ext_tw_video_thumb/701/pu/img/p.jpg", sources: [{ url: `${V}/701/pu/pl/avc1/640x360/v640.m3u8` }, { url: `${V}/701/pu/pl/mp4a/64000/a.m3u8` }, { url: `${V}/701/pu/vid/avc1/0/0/640x360/v640-init.mp4` }] }] },
  { id: "702", folderId: "__inbox__", text: "GIF", media: [{ type: "gif", poster: "https://pbs.twimg.com/tweet_video_thumb/g.jpg", sources: [{ url: "https://video.twimg.com/tweet_video/g.mp4" }] }] },
  { id: "703", folderId: "art", text: "本文だけのポスト。改行も\nそのまま表示します。" },
].map((p, i) => ({ url: `https://x.com/viewer/status/${p.id}`, author: "Viewer Test", handle: "@viewer", key: `${p.folderId}:${p.id}`, savedAt: Date.parse("2026-11-27T12:00:00Z") - i * 3600e3, ...p }));
const backup = { format: "x-bookmark-workspace", version: 1, folders: [{ id: "starter", name: "保存", color: "#368dd6", createdAt: 1, updatedAt: 1 }, { id: "art", name: "アート", color: "#ce7f83", createdAt: 2, updatedAt: 2 }], posts, settings: {} };

const browser = await firefox.launch({ headless: true, firefoxUserPrefs: { "media.autoplay.default": 0, "media.autoplay.blocking_policy": 0 } });
const requests = [];
async function setup(context) {
  await context.route("https://pbs.twimg.com/**", async (route) => {
    const n = Number(new URL(route.request().url()).pathname.match(/photo(\d+)/)?.[1] || 0);
    const colors = ["#496f78", "#9a6252", "#658076", "#5c6b95", "#8a7a55", "#6b5a8a"];
    await route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="${colors[n % 6]}"/><circle cx="800" cy="300" r="160" fill="#e8e2cf"/><text x="40" y="760" font-size="48" font-family="sans-serif" fill="#fff">MEDIA ${n}</text></svg>` });
  });
  await context.route("https://video.twimg.com/**", async (route) => {
    const url = new URL(route.request().url()); requests.push(url.pathname);
    const headers = { "access-control-allow-origin": "*" };
    const name = basename(url.pathname);
    if (name === "master700.m3u8") return route.fulfill({ headers, contentType: "application/vnd.apple.mpegurl", body: master });
    if (name === "g.mp4") return route.fulfill({ headers, contentType: "video/mp4", body: await readFile("tests/media-fixtures/clip.mp4") });
    try {
      const body = await readFile(`tests/media-fixtures/demuxed/${name}`);
      return route.fulfill({ headers, contentType: name.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp4", body });
    } catch { return route.fulfill({ status: 404, headers, body: "" }); }
  });
}
const errors = [];
try {
  // 1. Live viewer inside the userscript on X ----------------------------------
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: false, acceptDownloads: true });
  await setup(context);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript({ path: "tests/gm-stub.js" });
  await page.goto(base);
  await page.evaluate((b) => localStorage.setItem("gm:x-bookmark-workspace.v1", JSON.stringify({ revision: "viewer-test", backup: b })), backup);
  await page.addScriptTag({ path: "dist-userscript/x-bookmark-workspace.user.js" });
  await page.waitForFunction(() => window.__testMenuCommands?.["保存したポストを見る"]);
  await page.evaluate(() => __testMenuCommands["保存したポストを見る"]());
  const viewer = page.locator("#xbw-userscript-viewer");
  await viewer.locator(".v-post").first().waitFor();
  assert.equal(await viewer.locator(".v-post").count(), 6, "All lists each post once even when saved in two folders");
  assert.match(await viewer.locator(".v-post").first().innerText(), /写真のポスト[\s\S]*保存 ほか1/, "newest saved first, newest folder named");
  assert.equal(await viewer.locator('.v-text a[href="https://x.com/hashtag/%E3%83%8F%E3%83%83%E3%82%B7%E3%83%A5%E3%82%BF%E3%82%B0"]').count(), 1, "hashtags link to X");
  assert.ok(await page.evaluate(() => { const a = document.querySelector("#xbw-userscript-viewer").shadowRoot.querySelector(".v-app"); return a.scrollWidth <= a.clientWidth; }), "no horizontal overflow at 390px");
  await page.screenshot({ path: `${out}/01-timeline-mobile.png` });

  await viewer.getByRole("tab", { name: "アート" }).click();
  assert.equal(await viewer.locator(".v-post").count(), 3);
  assert.equal(await viewer.locator('[data-open="art:2"] .v-media[data-count="4"] .xbw-media-tile').count(), 4, "four-photo mosaic");
  await page.screenshot({ path: `${out}/02-folder-tab.png` });
  await viewer.getByRole("tab", { name: "すべて" }).click();

  // Video with X's separate audio rendition.
  await viewer.locator('[data-media-key="starter:700"]').click();
  const dialog = viewer.locator(".xbw-media-viewer");
  const video = dialog.locator("video");
  await page.waitForFunction(() => document.querySelector("#xbw-userscript-viewer").shadowRoot.querySelector(".xbw-media-viewer video")?.currentTime > 0.6, null, { timeout: 20000 });
  assert.equal(await video.evaluate((v) => v.mozHasAudio), true, "the separate HLS audio track is decoded");
  assert.equal(await video.evaluate((v) => v.videoHeight), 360, "highest quality by default");
  assert.ok(requests.some((p) => p.endsWith("/mp4a/64000/a.m3u8")), "audio playlist requested");
  await dialog.locator(".xbw-media-quality").filter({ hasText: "360p" }).waitFor();

  // Mute / volume.
  const muteButton = dialog.locator('.xbw-player-row [data-player="mute"]');
  const before = await video.evaluate((v) => v.muted);
  await dialog.locator(".xbw-player").hover();
  await muteButton.click();
  assert.equal(await video.evaluate((v) => v.muted), !before, "mute button toggles sound");
  await muteButton.click();
  assert.equal(await video.evaluate((v) => v.muted), before);
  if (before) { await muteButton.click(); }
  assert.equal(await video.evaluate((v) => v.muted), false);
  await page.keyboard.press("m");
  assert.equal(await video.evaluate((v) => v.muted), true, "M key mutes");
  await page.keyboard.press("m");
  assert.equal(await video.evaluate((v) => v.muted), false);
  await dialog.locator('[data-player="volume"]').evaluate((el) => { el.value = "40"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  assert.equal(await video.evaluate((v) => Math.round(v.volume * 100)), 40, "volume slider");

  // Quality menu.
  await dialog.locator(".xbw-player").hover();
  await dialog.getByRole("button", { name: "設定", exact: true }).click();
  await dialog.getByRole("menuitem", { name: /画質/ }).click();
  assert.deepEqual(await dialog.locator('[role="menuitemradio"]').allInnerTexts().then((t) => t.map((x) => x.trim().split(/\s+/)[0])), ["自動", "360p", "180p"]);
  await page.screenshot({ path: `${out}/03-quality-menu.png` });
  await dialog.getByRole("menuitemradio", { name: /180p/ }).click();
  await page.waitForFunction(() => document.querySelector("#xbw-userscript-viewer").shadowRoot.querySelector(".xbw-media-viewer video")?.videoHeight === 180, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("xbw-player-prefs")).quality), 180, "quality choice is remembered");
  await dialog.getByRole("button", { name: "設定", exact: true }).click();
  await dialog.getByRole("menuitem", { name: /再生速度/ }).click();
  await dialog.getByRole("menuitemradio", { name: "1.5x" }).click();
  assert.equal(await video.evaluate((v) => v.playbackRate), 1.5, "speed menu");
  await page.screenshot({ path: `${out}/04-video-player.png` });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("#xbw-userscript-viewer").shadowRoot.querySelector(".xbw-media-viewer").open);
  assert.equal(await viewer.locator(".xbw-media-viewer video").count(), 0, "closing stops the video");

  // An older save with only a video rendition + audio playlist is recombined.
  await page.evaluate(() => localStorage.setItem("xbw-player-prefs", JSON.stringify({ quality: "max", rate: 1 })));
  await viewer.locator('[data-media-key="starter:701"]').click();
  await page.waitForFunction(() => document.querySelector("#xbw-userscript-viewer").shadowRoot.querySelector(".xbw-media-viewer video")?.currentTime > 0.5, null, { timeout: 20000 });
  assert.equal(await video.evaluate((v) => v.mozHasAudio), true, "recombined audio plays");
  assert.ok(!requests.some((p) => p.includes("__xbw__")), "synthetic master never hits the network");
  await page.keyboard.press("Escape");

  // GIF loops, silently, without a volume control.
  await viewer.locator('[data-media-key="__inbox__:702"]').click();
  await page.waitForFunction(() => document.querySelector("#xbw-userscript-viewer").shadowRoot.querySelector(".xbw-media-viewer video")?.currentTime > 0.1, null, { timeout: 15000 });
  assert.equal(await video.evaluate((v) => v.loop && v.muted), true);
  assert.equal(await dialog.locator('[data-player="mute"]').count(), 0);
  await page.keyboard.press("Escape");

  // Detail page.
  await viewer.locator('[data-open="starter:1"] .v-text').click({ position: { x: 4, y: 4 } });
  await viewer.locator(".v-detail").waitFor();
  assert.equal(await viewer.locator(".v-detail .v-chip").count(), 2, "both folders are shown");
  await page.screenshot({ path: `${out}/05-detail.png` });
  await viewer.getByRole("button", { name: "戻る" }).click();
  await viewer.locator(".v-post").first().waitFor();

  // Search, media, folders.
  await viewer.getByRole("button", { name: "検索", exact: true }).click();
  await viewer.locator('input[type="search"]').fill("改行");
  assert.equal(await viewer.locator(".v-post").count(), 1);
  await page.screenshot({ path: `${out}/06-search.png` });
  await viewer.getByRole("button", { name: "メディア", exact: true }).click();
  assert.equal(await viewer.locator(".xbw-media-grid .xbw-media-tile").count(), 8, "every photo/video in the grid");
  await page.screenshot({ path: `${out}/07-media-grid.png` });
  await viewer.getByRole("button", { name: "フォルダ", exact: true }).click();
  assert.equal(await viewer.locator(".v-folder").count(), 4);
  await page.screenshot({ path: `${out}/08-folders.png` });

  // Settings: theme + export.
  await viewer.getByRole("button", { name: "設定", exact: true }).click();
  await viewer.getByRole("radio", { name: "ブラック" }).click();
  assert.equal(await viewer.evaluate((el) => el.dataset.theme), "dark");
  await page.screenshot({ path: `${out}/09-settings-dark.png` });
  const [download] = await Promise.all([page.waitForEvent("download"), viewer.getByRole("button", { name: /バックアップを書き出す/ }).click()]);
  const exported = JSON.parse(await readFile(await download.path(), "utf8"));
  assert.equal(exported.format, "x-bookmark-workspace");
  assert.equal(exported.posts.length, posts.length);
  await writeFile(`${out}/exported.json`, JSON.stringify(exported));
  await viewer.getByRole("button", { name: "閉じる", exact: true }).click();
  await viewer.getByRole("button", { name: "ホーム", exact: true }).click();
  await page.screenshot({ path: `${out}/10-timeline-dark.png` });
  await viewer.getByRole("button", { name: "Xに戻る" }).click();
  assert.equal(await viewer.evaluate((el) => el.style.display), "none");
  await context.close();

  // 2. Standalone site --------------------------------------------------------
  const site = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "light" });
  await setup(site);
  const s = await site.newPage();
  s.on("pageerror", (e) => errors.push(e.message));
  await s.goto(`${base}/viewer/`);
  await s.getByRole("heading", { name: "保存したポストを見る" }).waitFor();
  await s.screenshot({ path: `${out}/11-site-welcome.png` });
  await s.locator('input[type="file"]').setInputFiles(`${out}/exported.json`);
  await s.locator(".v-post").first().waitFor();
  assert.equal(await s.locator(".v-post").count(), 6);
  await s.reload();
  await s.locator(".v-post").first().waitFor();
  assert.equal(await s.locator(".v-post").count(), 6, "data persists in IndexedDB");
  await s.screenshot({ path: `${out}/12-site-timeline.png` });
  await s.locator('[data-open="art:703"]').click();
  await s.locator(".v-detail").waitFor();
  await s.goBack();
  await s.locator(".v-post").first().waitFor();
  assert.equal(await s.locator(".v-detail").count(), 0, "browser back returns to the list");
  await s.locator('[data-media-key="starter:700"]').click();
  await s.waitForFunction(() => document.querySelector(".xbw-media-viewer video")?.currentTime > 0.5, null, { timeout: 20000 });
  assert.equal(await s.locator(".xbw-media-viewer video").evaluate((v) => v.mozHasAudio), true, "site plays X video with audio");
  await s.screenshot({ path: `${out}/13-site-video.png` });
  await s.keyboard.press("Escape");
  await s.setViewportSize({ width: 1280, height: 900 });
  await s.screenshot({ path: `${out}/14-site-desktop.png` });
  await site.close();
  assert.equal(errors.length, 0, errors.join("\n"));
  console.log("PASS: separate audio track, mute/volume/M key, quality + speed menus, remembered quality, recombined old saves, GIF, live viewer tabs/detail/search/media/folders/theme/export, standalone import, persistence, history back, mobile layout.");
} finally { await browser.close(); server.close(); }
