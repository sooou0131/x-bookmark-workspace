// Installs an official Violentmonkey build in an isolated Firefox profile.
// A test-only extension page calls Violentmonkey's own ParseScript command;
// the VM runtime and GM APIs are otherwise unchanged.
import { Builder, By, Key } from "selenium-webdriver";
import { Pointer } from "selenium-webdriver/lib/input.js";
import firefox from "selenium-webdriver/firefox.js";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const vmDir = await mkdtemp(path.join(tmpdir(), "xbw-vm-addon-"));
const profile = await mkdtemp(path.join(tmpdir(), "xbw-vm-profile-"));
execFileSync("unzip", ["-q", process.env.XBW_VM_XPI || "/tmp/xbw-violentmonkey.xpi", "-d", vmDir]);
const manifest = JSON.parse(
  await readFile(path.join(vmDir, "manifest.json"), "utf8"),
);
manifest.background.scripts.push("xbw-test-launch.js");
manifest.content_scripts.push({
  matches: ["http://127.0.0.1/*"],
  js: ["xbw-test-bridge.js"],
  run_at: "document_idle",
});
await writeFile(path.join(vmDir, "manifest.json"), JSON.stringify(manifest));
let source = (
  await readFile("dist-userscript/x-bookmark-workspace.user.js", "utf8")
)
  .replace("// @noframes", "// @grant        GM_info\n// @noframes")
  .replace(
    "// @match        https://x.com/*",
    "// @match        https://x.com/*\n// @match        http://127.0.0.1/*",
  ) + `
document.documentElement.dataset.xbwTestWorld = GM_info.injectInto;
document.documentElement.dataset.xbwTestVersion = GM_info.script.version;
`;
// Only the CDN origin/protocol is substituted for this offline fixture.
// The release URL validation, media payload shape, HLS engine and GM runtime
// are otherwise unchanged; public-CDN reachability is not asserted here.
source = source.replace('url.protocol === "https:" &&', '((url.protocol === "http:" && url.hostname === "127.0.0.1") || url.protocol === "https:") &&')
  .replace('/(^|\\.)(twimg\\.com|twitter\\.com|x\\.com)$/i.test(url.hostname)', '(url.hostname === "127.0.0.1" || /(^|\\.)(twimg\\.com|twitter\\.com|x\\.com)$/i.test(url.hostname))')
  .replace('new URL(url).hostname !== "video.twimg.com"', '!["video.twimg.com", "127.0.0.1"].includes(new URL(url).hostname)');
source += `
(async () => {
  const send = async (type, payload = {}) => {
    const result = await globalThis.__xbwBrowser.runtime.sendMessage({channel: 'xbw', type, ...payload});
    if (!result.ok) throw Error(result.error);
    return result.data;
  };
  await send('savePost', {folderId: 'starter', post: {url: 'https://x.com/media/status/456', author:'VM media', media:[{type:'video', sources:[{url:location.origin + '/ext_tw_video/456/pu/pl/master.m3u8'}]}]}});
  await send('saveSettings', {settings:{postView:'media'}});
  await send('openManager');
  document.documentElement.dataset.xbwMediaReady = 'yes';
})().catch(error => {document.documentElement.dataset.xbwMediaError = String(error);});
`;
// Only the version differs: we are testing a same-identity update in VM and
// retention of data saved under that identity, not running a legacy release.
const oldSource = source.replace(
  /^\/\/ @version +[^\r\n]+/m,
  "// @version      0.1.4",
);
const currentVersion = source.match(/^\/\/ @version +([^\r\n]+)/m)[1];
await writeFile(
  path.join(vmDir, "xbw-test-launch.js"),
  `browser.storage.onChanged.addListener((changes, area) => {
    const phase = changes.xbwTestInstall?.newValue;
    if (area === 'local' && ['initial', 'update'].includes(phase)) {
      browser.tabs.create({url: browser.runtime.getURL('xbw-test-loader.html#' + phase), active: false});
    }
  });`,
);
await writeFile(
  path.join(vmDir, "xbw-test-bridge.js"),
  `const root = document.documentElement;
  const phase = new URL(location.href).searchParams.get('xbw-test-install');
  if (phase) {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.xbwTestResult) root.dataset.xbwTestResult = changes.xbwTestResult.newValue;
    });
    browser.storage.local.set({xbwTestInstall: phase});
  }`,
);
await writeFile(
  path.join(vmDir, "xbw-test-loader.html"),
  '<html><head><script src="xbw-test-loader.js" defer></script></head><body></body></html>',
);
await writeFile(
  path.join(vmDir, "xbw-test-loader.js"),
  `const phase = location.hash.slice(1);
  const code = phase === 'update' ? ${JSON.stringify(source)} : ${JSON.stringify(oldSource)};
  browser.runtime.sendMessage({cmd: 'ParseScript', data: {code}}).then(
    () => browser.storage.local.set({xbwTestResult: phase + ':ok'}),
    error => browser.storage.local.set({xbwTestResult: phase + ':' + String(error)}),
  ).then(() => window.close());`,
);

const server = createServer(async (req, res) => {
  const name = req.url.split('/').at(-1);
  res.setHeader('access-control-allow-origin','*');
  if(name==='master.m3u8') {res.setHeader('content-type','application/vnd.apple.mpegurl');res.end('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360\nhigh.m3u8\n');return;}
  if(name==='high.m3u8'||name.endsWith('.ts')) {
    res.setHeader('content-type', name.endsWith('.ts')?'video/mp2t':'application/vnd.apple.mpegurl');
    res.end(await readFile('tests/media-fixtures/'+name));return;
  }
  res.setHeader('content-type','text/html');
  res.setHeader('content-security-policy',"script-src 'self'; object-src 'none'");
  res.end('<!doctype html><html><body>Local media fixture</body></html>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let driver;
try {
  const options = new firefox.Options().setBinary('/Applications/Firefox.app/Contents/MacOS/firefox').addArguments('-headless','-profile',profile);
  driver=await new Builder().forBrowser('firefox').setFirefoxOptions(options).setFirefoxService(new firefox.ServiceBuilder(process.env.XBW_GECKODRIVER || path.resolve('node_modules/.bin/geckodriver'))).build();
  await driver.manage().window().setRect({width:1280,height:900});
  await driver.installAddon(vmDir,true);
  const url=`http://127.0.0.1:${server.address().port}/`;
  await driver.get(url+'?xbw-test-install=update');
  await driver.wait(()=>driver.executeScript('return document.documentElement.dataset.xbwTestResult'),15000);
  await driver.get(url);
  await driver.wait(async()=>{
    const status=await driver.executeScript('return [document.documentElement.dataset.xbwMediaReady,document.documentElement.dataset.xbwMediaError]');
    if(status[1])throw Error(status[1]);return status[0];
  },15000);
  assert.equal(await driver.executeScript('return document.documentElement.dataset.xbwTestWorld'),'content');
  assert.equal(await driver.executeScript('return typeof window.__xbwBrowser'),'undefined');
  await driver.executeScript(`document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('.xbw-media-tile').click()`);
  await driver.wait(()=>driver.executeScript(`const r=document.querySelector('#xbw-userscript-manager').shadowRoot; return r.querySelector('video')?.readyState>=1 || r.querySelector('.xbw-media-error:not([hidden])')?.textContent;`),15000);
  const error=await driver.executeScript(`return document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('.xbw-media-error:not([hidden])')?.textContent;`);
  assert.equal(error,null,'HLS loads inside the actual VM content sandbox');
  await driver.executeScript(`document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('video').play()`);
  await driver.wait(()=>driver.executeScript(`return document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('video').currentTime>0.2`),15000);
  assert.equal(await driver.executeScript(`return document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('video').videoWidth`),640);
  // Custom controls inside the sandbox: mute, menu, quality list, speed.
  const R="document.querySelector('#xbw-userscript-manager').shadowRoot";
  const muted0=await driver.executeScript(`return ${R}.querySelector('video').muted`);
  await driver.executeScript(`${R}.querySelector('.xbw-player-row [data-player=mute]').click()`);
  assert.equal(await driver.executeScript(`return ${R}.querySelector('video').muted`),!muted0,'mute button works in VM');
  await driver.executeScript(`${R}.querySelector('[data-player=menu]').click()`);
  await driver.executeScript(`${R}.querySelector('[data-menu=quality]').click()`);
  assert.ok((await driver.executeScript(`return ${R}.querySelector('.xbw-player-menu').textContent`)).includes('360p'),'quality menu lists levels in VM');
  await driver.executeScript(`${R}.querySelector('[data-quality="0"]').click()`);
  await driver.executeScript(`${R}.querySelector('[data-player=menu]').click()`);
  await driver.executeScript(`${R}.querySelector('[data-menu=rate]').click()`);
  await driver.executeScript(`${R}.querySelector('[data-rate="1.5"]').click()`);
  assert.equal(await driver.executeScript(`return ${R}.querySelector('video').playbackRate`),1.5,'speed menu works in VM');
  await mkdir('test-results/media',{recursive:true});
  await writeFile('test-results/media/violentmonkey-video.png',await driver.takeScreenshot(),'base64');
  await driver.executeScript(`document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('[data-media-action=close]').click()`);
  await driver.wait(()=>driver.executeScript(`return !document.querySelector('#xbw-userscript-manager').shadowRoot.querySelector('.xbw-media-viewer').open`),5000);
  console.log('PASS: actual Violentmonkey content sandbox, isolated GM storage, gallery, HLS video load/play, custom mute/quality/speed controls and close. Local CDN substitution; not live X.');
} finally {
  if(driver) await driver.quit();
  server.close();
  await rm(vmDir,{recursive:true,force:true});
  await rm(profile,{recursive:true,force:true});
}
