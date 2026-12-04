import { build, context } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
const { version } = JSON.parse(await readFile("package.json", "utf8"));
// Distribution: Violentmonkey installs from and checks for updates on GitHub.
const REPO = "sooou0131/x-bookmark-workspace";
const RAW = `https://raw.githubusercontent.com/${REPO}/main/dist-userscript`;
const watch = process.argv.includes("--watch");
await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });
await rm("dist-userscript", { recursive: true, force: true });
await mkdir("dist-userscript", { recursive: true });
await cp(
  "node_modules/fake-indexeddb/LICENSE",
  "dist-userscript/LICENSE.fake-indexeddb.txt",
);
await cp("node_modules/hls.js/LICENSE", "dist-userscript/LICENSE.hls.js.txt");
await cp("scripts/LICENSE.qrcode-generator.txt", "dist-userscript/LICENSE.qrcode-generator.txt");
await cp("node_modules/hls.js/LICENSE", "dist/LICENSE.hls.js.txt");
await rm("dist-viewer", { recursive: true, force: true });
await mkdir("dist-viewer", { recursive: true });
await cp("node_modules/hls.js/LICENSE", "dist-viewer/LICENSE.hls.js.txt");
await cp("scripts/LICENSE.qrcode-generator.txt", "dist-viewer/LICENSE.qrcode-generator.txt");
const USERSCRIPT_META = `// ==UserScript==
// @name         X Bookmark Workspace
// @namespace    x-bookmark-workspace.local
// @version      ${version}
// @description  長押しとドラッグでXのポストをフォルダに整理
// @homepageURL  https://github.com/${REPO}
// @supportURL   https://github.com/${REPO}/issues
// @downloadURL  ${RAW}/x-bookmark-workspace.user.js
// @updateURL    ${RAW}/x-bookmark-workspace.meta.js
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM.xmlHttpRequest
// @connect      x-bookmark-viewer.toumorokosi0131.workers.dev
// @inject-into  content
// @run-at       document-idle
// @noframes
// ==/UserScript==`;
// Violentmonkey reads only this header when it checks for updates.
await writeFile("dist-userscript/x-bookmark-workspace.meta.js", USERSCRIPT_META + "\n");
const jobs = [
  {
    entryPoints: ["src/background/index.js"],
    outfile: "dist/background.js",
    format: "iife",
  },
  {
    entryPoints: ["src/content/index.js"],
    outfile: "dist/content.js",
    format: "iife",
  },
  {
    entryPoints: ["src/userscript/index.js"],
    outfile: "dist-userscript/x-bookmark-workspace.user.js",
    format: "iife",
    banner: {
      js: `${USERSCRIPT_META}
/*! Includes fake-indexeddb, Copyright 2017 Jeremy Scheff, Apache-2.0.
 * Includes hls.js, Copyright Dailymotion and contributors, Apache-2.0.
 * Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0
 * Includes qrcode-generator, Copyright (c) 2009 Kazuhiko Arase, MIT.
 * License texts: https://github.com/${REPO}/tree/main/dist-userscript */`,
    },
  },
  {
    entryPoints: ["src/manager/index.js"],
    outfile: "dist/manager.js",
    format: "iife",
  },
];
// The standalone viewer is one self-contained HTML file, so it can be opened
// from disk, sent to a phone, or hosted as a static site.
async function writeViewer() {
  const result = await build({
    entryPoints: ["src/viewer/standalone.js"], bundle: true, write: false, minify: true,
    format: "iife", target: ["firefox115", "safari16", "chrome110"], loader: { ".css": "text" }, logLevel: "info",
  });
  const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const html = `<!doctype html>
<html lang="ja" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#ffffff">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="ブックマーク">
<meta name="referrer" content="no-referrer">
<title>保存したポスト</title>
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="icon.svg">
<style>html,body{margin:0;height:100%;background:#fff}@media (prefers-color-scheme:dark){html:not([data-theme="light"]),html:not([data-theme="light"]) body{background:#000}}</style>
</head>
<body>
<script>
/*! X Bookmark Workspace viewer ${version}. Includes hls.js, Copyright Dailymotion and contributors, Apache-2.0; qrcode-generator, Copyright (c) 2009 Kazuhiko Arase, MIT. */
${js}
</script>
</body>
</html>
`;
  await writeFile("dist-viewer/index.html", html);
  await cp("public/icons/icon.svg", "dist-viewer/icon.svg");
  await writeFile("dist-viewer/manifest.webmanifest", JSON.stringify({
    name: "保存したポスト", short_name: "ブックマーク", start_url: "./", scope: "./", display: "standalone",
    background_color: "#000000", theme_color: "#000000", lang: "ja",
    icons: [{ src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
  }, null, 2));
  // Network first, so a new build is picked up; the cached copy works offline.
  await writeFile("dist-viewer/sw.js", `const CACHE = "xbw-viewer-${version}";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon.svg"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html"))));
});
`);
}
await writeViewer();
for (const job of jobs) {
  const opts = {
    ...job,
    bundle: true,
    target: "firefox115",
    sourcemap: !job.outfile.startsWith("dist-userscript/"),
    loader: { ".css": "text" },
    logLevel: "info",
  };
  if (watch) {
    const ctx = await context(opts);
    await ctx.watch();
  } else await build(opts);
}
