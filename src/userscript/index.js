import { indexedDB as memoryIndexedDB } from "fake-indexeddb";
import * as db from "../background/database.js";
import managerCSS from "../../public/manager.css";
import themeCSS from "../../public/theme.css";
import { readForWrite, recordRevision } from "./revisions.js";
import { SYNC_ORIGIN, newSecret, deriveSync, encryptBackup, pairingLink } from "../shared/sync.js";

db.setDatabaseEngine(memoryIndexedDB);
const STORAGE_KEY = "x-bookmark-workspace.v1";
const MODE_KEY = "x-bookmark-workspace.mode";
const ENABLED_KEY = "x-bookmark-workspace.enabled";
const listeners = new Set();
let cachedRevision = null;
let queue = Promise.resolve();
let managerHost = null;
let managerView;

// Violentmonkey keeps this value in its own extension storage, not in X's
// IndexedDB. Each mutation is committed as one value after IDB validation.
const getSaved = () => GM.getValue(STORAGE_KEY, null);
const setSaved = (value) => GM.setValue(STORAGE_KEY, value);
const notify = (revision) => {
  for (const callback of listeners)
    callback({ xbwRevision: { newValue: revision } }, "local");
};
if (typeof GM_addValueChangeListener === "function") {
  GM_addValueChangeListener(STORAGE_KEY, (_name, _old, next, remote) => {
    if (remote) notify(next?.revision || Date.now());
  });
  GM_addValueChangeListener(ENABLED_KEY, (_name, _old, next, remote) => {
    if (remote) for (const callback of listeners)
      callback({ xbwEnabled: { newValue: next !== false } }, "local");
  });
}
async function exclusive(work) {
  const locks = navigator.locks;
  if (locks?.request) {
    const page = document.defaultView;
    let operation;
    // Firefox's LockManager calls the callback in the page realm (Bug 1873028).
    // The browser receives a completion signal with no data; the operation and
    // its result stay in the userscript. Do not publish the callback on the page.
    const waitForWork = () =>
      new page.Promise((release) => {
        operation = Promise.resolve().then(work);
        const finish = () => release();
        operation.then(finish, finish);
      });
    const callback =
      typeof exportFunction === "function"
        ? exportFunction(waitForWork, page)
        : waitForWork;
    await locks.request("x-bookmark-workspace-userscript", callback);
    return operation;
  }
  const result = queue.then(work, work);
  queue = result.catch(() => {});
  return result;
}
const handlers = {
  snapshot: () => db.snapshot(),
  createFolder: (m) => db.createFolder(m.folder),
  updateFolder: (m) => db.updateFolder(m.id, m.changes),
  reorderFolder: (m) => db.reorderFolder(m.id, m.direction),
  duplicateFolder: (m) => db.duplicateFolder(m.id),
  deleteFolder: (m) => db.deleteFolder(m.id, m.disposition),
  savePost: (m) => db.savePost(m.folderId, m.post, { sourceKey: m.sourceKey }),
  undoSave: (m) => db.undoSave(m.saved, m.previous),
  movePost: (m) => db.movePost(m.key, m.folderId),
  undoMove: (m) => db.undoMove(m.record),
  deletePost: (m) => db.deletePost(m.key),
  restorePost: (m) => db.restorePost(m.post),
  importVisible: (m) => db.importVisible(m.posts),
  enrichMedia: (m) => db.enrichMedia(m.posts),
  saveSettings: (m) => db.saveSettings(m.settings),
  resetLayout: () => db.resetLayout(),
  exportBackup: () => db.exportBackup(),
  restoreBackup: (m) => db.restoreBackup(m.backup),
};
const readOnly = new Set(["snapshot", "exportBackup"]);
async function dispatch(message) {
  try {
    // A tiny separate value keeps the switch immediate even with many posts.
    if (message.type === "getEnabled")
      return { ok: true, data: (await GM.getValue(ENABLED_KEY, true)) !== false };
    if (message.type === "setEnabled") {
      await GM.setValue(ENABLED_KEY, message.enabled !== false);
      return { ok: true, data: message.enabled !== false };
    }
    if (message.type === "openManager") {
      await openManager(message.folderId, message.folderAction);
      return { ok: true };
    }
    if (message.type === "getMode")
      return { ok: true, data: sessionStorage.getItem(MODE_KEY) === "1" };
    if (message.type === "setMode") {
      sessionStorage.setItem(MODE_KEY, message.active ? "1" : "0");
      return { ok: true };
    }
    if (!Object.hasOwn(handlers, message.type))
      throw new Error("対応していない操作です");
    let ownRevision;
    const result = await exclusive(async () => {
      const reading = readOnly.has(message.type);
      const saved = reading ? await getSaved() : await readForWrite(getSaved);
      if (saved?.backup && saved.revision !== cachedRevision) {
        await db.restoreBackup(saved.backup);
        cachedRevision = saved.revision;
      }
      if (reading) return handlers[message.type](message);
      const before = await db.exportBackup();
      try {
        const value = await handlers[message.type](message);
        const backup = await db.exportBackup();
        const revision = crypto.randomUUID();
        const lastCommit = Number.isFinite(saved?.committedAt) ? saved.committedAt : 0;
        const committedAt = Math.max(Date.now(), lastCommit + 1);
        await setSaved({ revision, backup, committedAt });
        await recordRevision(revision, committedAt);
        cachedRevision = revision;
        ownRevision = revision;
        notify(revision);
        return value;
      } catch (error) {
        await db.restoreBackup(before);
        throw error;
      }
    });
    if (ownRevision) scheduleUpload();
    return { ok: true, data: result, revision: ownRevision };
  } catch (error) {
    console.error("X Bookmark Workspace:", error);
    return { ok: false, error: error?.message || "処理に失敗しました" };
  }
}
globalThis.__xbwBrowser = {
  runtime: { sendMessage: dispatch },
  storage: { onChanged: { addListener: (fn) => listeners.add(fn) } },
};
async function openManager(folderId, folderAction) {
  if (managerHost) {
    managerHost.style.display = "block";
    if (folderId) await (await managerView).openFolder(folderId, folderAction);
    return;
  }
  managerHost = document.createElement("div");
  managerHost.id = "xbw-userscript-manager";
  managerHost.style.cssText =
    "position:fixed;inset:0;z-index:2147483647;display:block;";
  document.documentElement.append(managerHost);
  const root = managerHost.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = themeCSS + managerCSS;
  const bar = document.createElement("div");
  bar.className = "vm-header";
  const label = document.createElement("span");
  label.textContent = "Bookmark Workspace";
  const close = document.createElement("button");
  close.className = "vm-close";
  close.type = "button";
  close.textContent = "Xに戻る";
  close.addEventListener("click", () => {
    managerHost.style.display = "none";
  });
  const viewerButton = document.createElement("button");
  viewerButton.className = "vm-viewer";
  viewerButton.type = "button";
  viewerButton.textContent = "ビューアで見る";
  viewerButton.addEventListener("click", () => {
    managerHost.style.display = "none";
    openViewer().catch(reportError);
  });
  const actions = document.createElement("span");
  actions.className = "vm-actions";
  actions.append(viewerButton, close);
  bar.append(label, actions);
  const mount = document.createElement("div");
  mount.id = "app";
  root.append(style, bar, mount);
  globalThis.__xbwManagerRoot = root;
  managerView = import("../manager/index.js");
  await (await managerView).openFolder(folderId, folderAction);
}

// Phone sync ----------------------------------------------------------------
// The secret stays in Violentmonkey storage. Each change uploads an encrypted
// copy (debounced) through GM.xmlHttpRequest, which X's CSP does not restrict.
const SYNC_KEY = "x-bookmark-workspace.sync";
let syncState = { enabled: false, link: "", lastUpload: 0, error: "", busy: false };
let uploadTimer = 0;
const syncListeners = new Set();
const syncChanged = () => { for (const fn of syncListeners) fn(); };
function syncRequest(method, path, token, body) {
  const url = `${SYNC_ORIGIN}${path}`;
  if (typeof GM?.xmlHttpRequest === "function")
    return new Promise((resolve, reject) => {
      GM.xmlHttpRequest({
        method, url, data: body, headers: { "content-type": "application/json", "x-sync-token": token },
        onload: (r) => (r.status >= 200 && r.status < 300 ? resolve(r) : reject(new Error(syncFailure(r.status)))),
        onerror: () => reject(new Error("同期サーバーに接続できません")),
        ontimeout: () => reject(new Error("同期がタイムアウトしました")),
        timeout: 60000,
      });
    });
  return fetch(url, { method, body, headers: { "content-type": "application/json", "x-sync-token": token } })
    .then((r) => { if (!r.ok) throw new Error(syncFailure(r.status)); return r; });
}
function syncFailure(status) {
  if (status === 403) return "同期先が別の端末に使われています";
  if (status === 413) return "データが大きすぎて同期できません";
  // The shared server's daily storage limit (resets at 9:00 JST).
  if (status === 503) return "同期サーバーが今日の上限に達したか、一時的に使えません。時間をおいて「今すぐ同期」を押してください";
  return `同期に失敗しました（${status}）`;
}
async function readSync() {
  const saved = await GM.getValue(SYNC_KEY, null);
  const secret = saved?.secret || "";
  syncState = { ...syncState, enabled: Boolean(secret), link: secret ? pairingLink(secret) : "", lastUpload: saved?.lastUpload || 0 };
  return saved;
}
async function uploadNow() {
  const saved = await readSync();
  if (!saved?.secret) return;
  clearTimeout(uploadTimer);
  syncState.busy = true; syncChanged();
  try {
    const { id, token, key } = await deriveSync(saved.secret);
    const backup = await dispatch({ channel: "xbw", type: "exportBackup" });
    if (!backup.ok) throw new Error(backup.error);
    await syncRequest("PUT", `/api/sync/${id}`, token, await encryptBackup(backup.data, key));
    const lastUpload = Date.now();
    await GM.setValue(SYNC_KEY, { ...saved, lastUpload });
    syncState = { ...syncState, lastUpload, error: "" };
  } catch (error) {
    syncState.error = error?.message || "同期に失敗しました";
    console.error("X Bookmark Workspace sync:", error);
  } finally { syncState.busy = false; syncChanged(); }
}
function scheduleUpload() {
  if (!syncState.enabled) return;
  clearTimeout(uploadTimer);
  uploadTimer = setTimeout(() => { uploadNow(); }, 8000);
}
const syncReady = readSync().catch(() => {});
const syncApi = {
  status: () => syncState,
  onChange: (fn) => syncListeners.add(fn),
  async enable() {
    const saved = await GM.getValue(SYNC_KEY, null);
    if (!saved?.secret) await GM.setValue(SYNC_KEY, { secret: newSecret(), lastUpload: 0 });
    await uploadNow();
  },
  now: () => uploadNow(),
  async disable() {
    const saved = await readSync();
    if (saved?.secret) {
      try { const { id, token } = await deriveSync(saved.secret); await syncRequest("DELETE", `/api/sync/${id}`, token); }
      catch (error) { console.error("X Bookmark Workspace sync:", error); }
    }
    await GM.setValue(SYNC_KEY, null);
    syncState = { enabled: false, link: "", lastUpload: 0, error: "", busy: false };
    syncChanged();
  },
};
if (typeof GM_addValueChangeListener === "function")
  GM_addValueChangeListener(SYNC_KEY, (_n, _o, _v, remote) => { if (remote) readSync().then(syncChanged); });
let viewerHost = null;
let viewerApi = null;
// X's body colour tells which of its three themes is active.
function xTheme() {
  const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.map(Number) || [255, 255, 255];
  if (rgb[0] < 8 && rgb[1] < 8 && rgb[2] < 8) return "dark";
  if (rgb[0] + rgb[1] + rgb[2] < 200) return "dim";
  return "light";
}
async function openViewer() {
  if (viewerHost) {
    viewerHost.style.display = "block";
    viewerApi?.applyTheme();
    await viewerApi?.reload();
    return;
  }
  viewerHost = document.createElement("div");
  viewerHost.id = "xbw-userscript-viewer";
  viewerHost.style.cssText = "position:fixed;inset:0;z-index:2147483647;display:block;";
  // Keep X's own keyboard shortcuts from acting on the page underneath.
  for (const type of ["keydown", "keyup", "keypress"])
    viewerHost.addEventListener(type, (event) => event.stopPropagation());
  viewerHost.addEventListener("wheel", (event) => event.stopPropagation(), { passive: true });
  document.documentElement.append(viewerHost);
  const root = viewerHost.attachShadow({ mode: "open" });
  const { mountViewer } = await import("../viewer/app.js");
  await syncReady;
  const call = async (type) => {
    const r = await dispatch({ channel: "xbw", type });
    if (!r.ok) throw new Error(r.error);
    return r.data;
  };
  viewerApi = mountViewer(root, {
    mode: "live",
    load: () => call("snapshot"),
    subscribe: (callback) => listeners.add((changes) => { if (changes.xbwRevision) callback(); }),
    exportBackup: () => call("exportBackup"),
    sync: syncApi,
  }, {
    themeHost: viewerHost,
    xTheme,
    onClose: () => {
      viewerApi?.closeMedia();
      viewerHost.style.display = "none";
      if (location.hash === "#xbw-viewer") history.replaceState(history.state, "", location.pathname + location.search);
    },
  });
}
const content = import("../content/index.js");
const reportError = (error) => console.error("X Bookmark Workspace:", error);
content.catch(reportError);
if (typeof GM_registerMenuCommand === "function") {
  GM_registerMenuCommand("新規フォルダを作成", () => {
    content
      .then(({ openFolderCreation }) => openFolderCreation())
      .catch(reportError);
  });
  GM_registerMenuCommand("保存したポストを見る", () => {
    openViewer().catch(reportError);
  });
  GM_registerMenuCommand("ブックマーク管理を開く", () => {
    openManager().catch(reportError);
  });
}
// https://x.com/home#xbw-viewer opens the viewer directly (bookmarkable).
if (location.hash === "#xbw-viewer") openViewer().catch(reportError);
addEventListener("hashchange", () => {
  if (location.hash === "#xbw-viewer") openViewer().catch(reportError);
});
