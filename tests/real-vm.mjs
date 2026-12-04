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
execFileSync("unzip", ["-q", "/tmp/xbw-violentmonkey.xpi", "-d", vmDir]);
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
const source = (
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
const fixture = await readFile("tests/fixture.html", "utf8");
const [scriptTag, fixtureScript] = fixture.match(/<script>([\s\S]*?)<\/script>/);
const strictFixture = fixture.replace(scriptTag, '<script src="/fixture.js"></script>');
const server = createServer((req, res) => {
  if (req.url === "/fixture.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end(fixtureScript);
    return;
  }
  res.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    // X's CSP can make Violentmonkey's auto mode run in a content sandbox.
    "content-security-policy": "script-src 'self'; object-src 'none'",
  });
  res.end(strictFixture);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
let driver;
try {
  const startFirefox = async () => {
    const options = new firefox.Options()
      .setBinary("/Applications/Firefox.app/Contents/MacOS/firefox")
      .addArguments("-headless", "-profile", profile)
      .setPreference("extensions.webextensions.keepStorageOnUninstall", true)
      .setPreference("extensions.webextensions.keepUuidOnUninstall", true);
    const service = new firefox.ServiceBuilder(
      path.resolve("node_modules/.bin/geckodriver"),
    );
    return new Builder()
      .forBrowser("firefox")
      .setFirefoxOptions(options)
      .setFirefoxService(service)
      .build();
  };
  driver = await startFirefox();
  await driver.manage().window().setRect({ width: 1440, height: 900 });
  await driver.installAddon(vmDir, true);
  const url = `http://127.0.0.1:${server.address().port}/`;
  const main = await driver.getWindowHandle();
  const installScript = async (phase) => {
    await driver.get(`${url}?xbw-test-install=${phase}`);
    const result = await driver.wait(
      () => driver.executeScript("return document.documentElement.dataset.xbwTestResult"),
      10000,
      `Violentmonkey did not finish installing the script (${phase})`,
    );
    assert.equal(result, `${phase}:ok`);
  };
  const waitForFolders = () => driver.wait(
    () => driver.executeScript(
      `const root = document.querySelector('#xbw-root')?.shadowRoot;
      return document.documentElement.dataset.xbwTestWorld === 'content' &&
        root?.querySelector('[data-action=new]')?.hidden === false;`,
    ),
    15000,
    "Violentmonkey did not load folders in the content sandbox",
  );
  await installScript("initial");
  await driver.get(url);
  await waitForFolders();
  assert.equal(
    await driver.executeScript("return typeof window.__xbwBrowser"),
    "undefined",
    "the userscript's storage adapter must remain isolated from the site",
  );
  // Begin with no folders, as when the user has not configured a destination.
  await driver.executeScript(
    'document.querySelector("#xbw-root").shadowRoot.querySelector("[data-action=manager]").click()',
  );
  await driver.wait(
    async () =>
      driver.executeScript(
        'return !!document.querySelector("#xbw-userscript-manager")?.shadowRoot?.querySelector("[data-action=folder-menu]")',
      ),
    10000,
    "manager did not open",
  );
  await driver.executeScript(
    'document.querySelector("#xbw-userscript-manager").shadowRoot.querySelector("[data-action=folder-menu]").click()',
  );
  await driver.executeScript(
    'document.querySelector("#xbw-userscript-manager").shadowRoot.querySelector("[data-action=confirm-delete-folder]").click()',
  );
  await driver.executeScript(
    'document.querySelector("#xbw-userscript-manager").shadowRoot.querySelector("[data-action=delete-folder-inbox]").click()',
  );
  await driver.wait(
    async () =>
      driver.executeScript(
        'return !document.querySelector("#xbw-userscript-manager").shadowRoot.querySelector(".folder-row")',
      ),
    10000,
    "default folder was not removed",
  );
  await driver.executeScript(
    'document.querySelector("#xbw-userscript-manager").shadowRoot.querySelector(".vm-close").click()',
  );
  const overlayElement = async (selector) => {
    const shadow = await driver.findElement(By.id("xbw-root")).getShadowRoot();
    return shadow.findElement(By.css(selector));
  };
  const waitForCount = (count) => driver.wait(
    () => driver.executeScript(
      'return document.querySelector("#xbw-root")?.shadowRoot?.querySelector(".count")?.textContent === arguments[0]',
      `${count}フォルダ`,
    ),
    10000,
    `expected ${count} folders`,
  );
  const center = (selector, shadow = false) => driver.executeScript(
    `const root = arguments[1] ? document.querySelector('#xbw-root').shadowRoot : document;
    const r = root.querySelector(arguments[0]).getBoundingClientRect();
    return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)};`,
    selector,
    shadow,
  );
  const photo = '[data-testid="tweetPhoto"] img';
  const holdPhoto = async () => {
    const point = await center(photo);
    await driver.actions({ async: true }).move({ ...point, duration: 0 }).press().perform();
    await driver.wait(
      () => driver.executeScript(
        'return !!document.querySelector("#xbw-root").shadowRoot.querySelector(".active .preview")',
      ),
      5000,
      "long press on the post's linked photo did not open the organizer",
    );
    await driver.actions({ async: true }).release().perform();
    return point;
  };
  const editFolder = async (name) => {
    const button = await overlayElement('[data-action="new"]');
    assert.equal((await button.getText()).trim(), "新規フォルダを作成");
    await button.click();
    await (await overlayElement("#new-folder")).sendKeys(name);
  };
  const submitFolder = async () => (await overlayElement(".form-submit")).click();

  await waitForCount(0);
  await driver.findElement(By.css(photo)).click();
  assert.equal(await driver.executeScript("return window.fixturePhotoClicks"), 1);
  assert.equal(await driver.executeScript(
    'return !!document.querySelector("#xbw-root").shadowRoot.querySelector(".active")',
  ), false, "a short click still opens the photo normally");
  const point = await holdPhoto();
  assert.equal(await driver.executeScript("return window.fixturePhotoClicks"), 1);
  await editFolder("最初のフォルダ");
  await driver.executeScript(
    'document.querySelector("#xbw-root").shadowRoot.getElementById("new-folder-color").value="#ce7f83";',
  );
  await mkdir("test-results", { recursive: true });
  await writeFile(
    "test-results/real-violentmonkey-folder.png",
    await driver.takeScreenshot(),
    "base64",
  );
  await submitFolder();
  await waitForCount(1);
  assert.equal(
    await (await overlayElement(".free-stage .folder-name")).getText(),
    "最初のフォルダ",
  );
  assert.equal(
    await driver.executeScript(
      'return !!document.querySelector("#xbw-root").shadowRoot.querySelector(".active")',
    ),
    true,
    "creation keeps mode open",
  );
  const folder = await center(".free-stage [data-folder]", true);
  await driver
    .actions({ async: true })
    .move({ ...point, duration: 0 })
    .press()
    .move({ ...folder, duration: 150 })
    .release()
    .perform();
  await driver.wait(
    async () =>
      driver.executeScript(
        'return document.querySelector("#xbw-root").shadowRoot.querySelector(".folder-meta")?.textContent.includes("1件")',
      ),
    10000,
    "post not saved",
  );
  const floating = ".free-stage [data-folder]";
  const folderBody = `${floating} .folder-art`;
  const artWidth = () => driver.executeScript(
    'return document.querySelector("#xbw-root").shadowRoot.querySelector(".free-stage .folder-art").getBoundingClientRect().width',
  );
  const feedback = (text) => driver.wait(
    () => driver.executeScript(
      'return document.querySelector("#xbw-root").shadowRoot.querySelector(".toast").textContent.includes(arguments[0])',
      text,
    ),
    7000,
    text,
  );
  const menuVisible = () => driver.executeScript(
    'return !document.querySelector("#xbw-root").shadowRoot.getElementById("folder-context-menu").hidden',
  );
  const managerVisible = () => driver.executeScript(
    'return document.querySelector("#xbw-userscript-manager")?.style.display === "block"',
  );
  const folderDialogVisible = () => driver.executeScript(
    'return document.querySelector("#xbw-root").shadowRoot.querySelector("#folder-dialog").open',
  );
  const dragFrom = async (from, dx, dy) => driver.actions({ async: true })
    .move({ ...from, duration: 0 })
    .press()
    .move({ x: from.x + dx, y: from.y + dy, duration: 180 })
    .release()
    .perform();
  const originalCenter = await center(floating, true);
  const originalWidth = await artWidth();
  await dragFrom(await center(folderBody, true), 175, 230);
  await feedback("配置を保存しました");
  const movedCenter = await center(floating, true);
  assert.ok(Math.abs(movedCenter.x - originalCenter.x - 175) < 3, "the folder follows its body drag");
  assert.equal(await managerVisible(), false, "a body drag must not open the folder");

  await dragFrom(await center(`${floating} [data-resize=se]`, true), 28, 24);
  await feedback("のサイズを");
  const largerWidth = await artWidth();
  assert.ok(largerWidth > originalWidth + 20, "the corner enlarges the folder");
  const resizeMessage = await (await overlayElement(".toast")).getText();
  await dragFrom(await center(`${floating} [data-resize=e]`, true), -12, 0);
  await driver.wait(async () =>
    (await (await overlayElement(".toast")).getText()) !== resizeMessage &&
    (await artWidth()) < largerWidth - 6,
  7000, "the side shrinks and saves the folder");
  let adjustedWidth = await artWidth();
  assert.ok(adjustedWidth > originalWidth, "the new size is distinct from the default");
  assert.equal(await managerVisible(), false, "a resize must not open the folder");

  const finger = new Pointer("xbw-test-touch", Pointer.Type.TOUCH);
  const touchCenter = await center(floating, true);
  const touchStart = await center(folderBody, true);
  await driver.actions({ async: true }).insert(finger,
    finger.move({ ...touchStart, duration: 0 }),
    finger.press(),
    finger.move({ x: touchStart.x + 40, y: touchStart.y + 44, duration: 180 }),
    finger.release(),
  ).perform();
  await feedback("配置を保存しました");
  assert.ok((await center(floating, true)).x > touchCenter.x + 35, "touch moves the folder body");

  const press = await center(`${floating} [data-resize=e]`, true);
  await driver.actions({ async: true }).move({ ...press, duration: 0 }).press().perform();
  await driver.wait(menuVisible, 4000, "folder long press opens the menu");
  await driver.actions({ async: true }).release().perform();
  assert.equal(await menuVisible(), true, "releasing a long press keeps the menu open");
  assert.equal(await folderDialogVisible(), false, "long press must not open the folder");
  await driver.actions({ async: true }).sendKeys(Key.ESCAPE).perform();
  assert.equal(await menuVisible(), false);

  await driver.actions({ async: true }).contextClick(await overlayElement(floating)).perform();
  await driver.wait(menuVisible, 5000, "right-click opens folder actions");
  await writeFile("test-results/real-violentmonkey-folder-actions.png", await driver.takeScreenshot(), "base64");
  await (await overlayElement('[data-folder-command="delete"]')).click();
  await driver.wait(folderDialogVisible, 5000, "right-click delete opens an in-place confirmation");
  assert.equal(await managerVisible(), false, "deleting must not open management");
  assert.equal(await (await overlayElement('#folder-dialog [data-action="delete-folder-inbox"]')).isDisplayed(), true);
  await writeFile("test-results/folder-delete-in-place.png", await driver.takeScreenshot(), "base64");
  await (await overlayElement('#folder-dialog [data-folder-dialog="close"]')).click();
  await waitForCount(1);
  await (await overlayElement(`${floating} [data-resize=e]`)).click();
  await driver.wait(folderDialogVisible, 5000, "one left-click opens the folder in place");
  assert.equal(await (await overlayElement("#folder-dialog-title")).getText(), "最初のフォルダ");
  assert.equal(await (await overlayElement(".folder-saved-post")).isDisplayed(), true);
  await (await overlayElement('[data-folder-post-view="icons"]')).click();
  assert.equal(await (await overlayElement('.folder-saved-posts[data-view="icons"]')).isDisplayed(), true);
  await (await overlayElement('#folder-dialog [data-folder-dialog="close"]')).click();

  await driver.actions({ async: true }).contextClick(await overlayElement(floating)).perform();
  await (await overlayElement('[data-folder-command="edit"]')).click();
  await driver.wait(folderDialogVisible, 5000, "editing opens an in-place form");
  const size = await overlayElement("#folder-dialog #folder-size");
  assert.equal(await size.getAttribute("max"), "300");
  await size.clear();
  await size.sendKeys("300");
  await (await overlayElement('#folder-inline-form button[type="submit"]')).click();
  await driver.wait(async () => !await folderDialogVisible(), 7000, "save closes the folder editor");
  await driver.wait(async () => (await artWidth()) >= 235, 5000, "larger individual sizes apply to the free workspace");
  adjustedWidth = await artWidth();
  assert.equal(await managerVisible(), false);
  // Real GM storage updates in a second tab must neither close nor clear a draft.
  await editFolder("同時作成 A");
  await driver.switchTo().newWindow("tab");
  const other = await driver.getWindowHandle();
  await driver.get(url);
  await waitForFolders();
  await holdPhoto();
  await editFolder("別タブのフォルダ");
  await submitFolder();
  await waitForCount(2);
  await driver.switchTo().window(main);
  await waitForCount(2);
  assert.ok(await artWidth() > originalWidth, "the resized folder keeps its own scale");
  assert.ok(Math.abs(await driver.executeScript(
    'return document.querySelector("#xbw-root").shadowRoot.querySelectorAll(".free-stage .folder-art")[1].getBoundingClientRect().width',
  ) - originalWidth) < 2, "a different folder keeps its standard size");
  assert.equal(await (await overlayElement("#new-folder")).getAttribute("value"), "同時作成 A");

  // Ask both tabs to submit at once so they contend for the same write lock.
  await driver.switchTo().window(other);
  await editFolder("同時作成 B");
  await driver.executeScript(`
    const channel = new BroadcastChannel('xbw-vm-test');
    channel.onmessage = () => {
      document.documentElement.dataset.xbwTestPeer = 'submit';
      document.querySelector('#xbw-root').shadowRoot.querySelector('.new-form').requestSubmit();
      channel.close();
    };`);
  await driver.switchTo().window(main);
  await driver.executeScript(`
    const channel = new BroadcastChannel('xbw-vm-test');
    channel.postMessage('submit');
    document.querySelector('#xbw-root').shadowRoot.querySelector('.new-form').requestSubmit();
    channel.close();`);
  try {
    await waitForCount(4);
    await driver.switchTo().window(other);
    await waitForCount(4);
  } catch (error) {
    for (const handle of [main, other]) {
      await driver.switchTo().window(handle);
      console.error(await driver.executeScript(`
        const root = document.querySelector('#xbw-root').shadowRoot;
        return {folders: Array.from(root.querySelectorAll('.free-stage .folder-name'), el => el.textContent),
          draft: root.getElementById('new-folder')?.value,
          toast: root.querySelector('.toast').textContent, peer: document.documentElement.dataset.xbwTestPeer};`));
    }
    throw error;
  }
  await driver.close();
  await driver.switchTo().window(main);

  await installScript("update");
  await driver.get(url);
  await waitForFolders();
  assert.equal(await driver.executeScript("return document.documentElement.dataset.xbwTestVersion"), currentVersion);
  await waitForCount(4);
  await driver.wait(
    async () =>
      driver.executeScript(
        'return document.querySelector("#xbw-root")?.shadowRoot?.querySelector(".folder-meta")?.textContent.includes("1件")',
      ),
    15000,
    "storage did not persist update and reload",
  );
  assert.equal(
    await driver.executeScript(
      'return document.querySelectorAll("#xbw-root").length',
    ),
    1,
    "update must replace the existing userscript",
  );
  await driver.executeScript(
    'document.querySelector("#xbw-root").shadowRoot.querySelector("[data-action=manager]").click()',
  );
  await driver.wait(
    async () =>
      driver.executeScript(
        'return !!document.querySelector("#xbw-userscript-manager")?.shadowRoot?.querySelector(".post-card")',
      ),
    10000,
    "manager not shown",
  );
  await writeFile(
    "test-results/real-violentmonkey.png",
    await driver.takeScreenshot(),
    "base64",
  );
  await driver.quit();
  driver = null;
  driver = await startFirefox();
  // Switch from the temporary test build to the unmodified, signed AMO build.
  await driver.installAddon("/tmp/xbw-violentmonkey.xpi", false);
  await driver.get(url);
  await waitForFolders();
  await waitForCount(4);
  assert.ok(Math.abs((await artWidth()) - adjustedWidth) < 2, "resizing persists after a browser restart");
  await driver.executeScript(
    'document.querySelector("#xbw-root").shadowRoot.querySelector("[data-action=manager]").click()',
  );
  await driver.wait(
    async () =>
      driver.executeScript(
        'return !!document.querySelector("#xbw-userscript-manager")?.shadowRoot?.querySelector(".post-card")',
      ),
    15000,
    "saved data did not survive browser restart",
  );
  await driver.quit();
  driver = null;
  driver = await startFirefox();
  await driver.get(url);
  await waitForFolders();
  await waitForCount(4);
  await driver.executeScript(
    'document.querySelector("#xbw-root").shadowRoot.querySelector("[data-action=manager]").click()',
  );
  await driver.wait(
    async () =>
      driver.executeScript(
        'return !!document.querySelector("#xbw-userscript-manager")?.shadowRoot?.querySelector(".post-card")',
      ),
    15000,
    "data did not persist under signed Violentmonkey after restart",
  );
  console.log(
    `Violentmonkey ${manifest.version}: folder body drag and touch, edge/corner resize, left click, long press, right-click deletion confirmation, drop, draft, update and restart passed`,
  );
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  if (driver) await driver.quit();
  server.close();
  await rm(vmDir, { recursive: true, force: true });
  await rm(profile, { recursive: true, force: true });
}
