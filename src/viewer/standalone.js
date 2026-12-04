// Standalone viewer site: data comes from an imported backup file or, when
// paired, from the encrypted sync copy. It is kept in this browser's IndexedDB.
import { mountViewer } from "./app.js";
import { normalizePost, INBOX, safeText } from "../shared/defaults.js";
import { SYNC_ORIGIN, validSecret, deriveSync, decryptBackup } from "../shared/sync.js";

const DB = "xbw-viewer", STORE = "data", KEY = "backup";
let memory = null; // Used when IndexedDB is unavailable (private windows).
function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idb(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("保存に失敗しました"));
    });
  } finally { db.close(); }
}
async function readStored() {
  try { return (await idb("readonly", (s) => s.get(KEY))) || memory; } catch { return memory; }
}
async function writeStored(value) {
  memory = value;
  try { await idb("readwrite", (s) => (value ? s.put(value, KEY) : s.delete(KEY))); }
  catch { /* Falls back to this tab only. */ }
}

// Accept only the extension's backup format and re-validate every field.
export function parseBackup(text) {
  let input;
  try { input = JSON.parse(text); } catch { throw new Error("JSONファイルとして読み込めません"); }
  if (!input || input.format !== "x-bookmark-workspace" || input.version !== 1 || !Array.isArray(input.folders) || !Array.isArray(input.posts))
    throw new Error("X Bookmark Workspaceのバックアップではありません");
  const folders = input.folders
    .filter((f) => f && typeof f.id === "string" && f.id && f.id !== INBOX)
    .map((f, i) => ({ id: f.id.slice(0, 100), name: safeText(f.name, 100) || "フォルダ", color: /^#[0-9a-f]{6}$/i.test(f.color) ? f.color : "#368dd6", order: i }));
  const ids = new Set(folders.map((f) => f.id));
  const posts = [];
  for (const p of input.posts) {
    try {
      const post = normalizePost(p);
      const folderId = ids.has(p.folderId) ? p.folderId : INBOX;
      posts.push({ ...post, folderId, key: `${folderId}:${post.id}`, savedAt: Number(p.savedAt) || 0 });
    } catch { /* Skip records without a valid post URL. */ }
  }
  return { folders, posts, exportedAt: safeText(input.exportedAt, 40) };
}

let importedAt = 0;
const source = {
  mode: "file",
  async load() {
    const stored = await readStored();
    importedAt = stored?.importedAt || 0;
    return stored || { folders: [], posts: [] };
  },
  async importFile(file) {
    if (file.size > 200 * 1024 * 1024) throw new Error("ファイルが大きすぎます");
    const parsed = parseBackup(await file.text());
    await writeStored({ ...parsed, importedAt: Date.now() });
  },
  async clear() { await writeStored(null); },
  importedAt: () => importedAt,
};
// Pairing: the QR link carries the secret in the URL fragment, which is never
// sent to the server. It is kept in this browser and removed from the URL.
const SYNC_KEY = "xbw-viewer-sync";
const readSecret = () => { try { return localStorage.getItem(SYNC_KEY) || ""; } catch { return ""; } };
const pairing = location.hash.match(/^#sync=([A-Za-z0-9_-]{32})$/)?.[1];
if (pairing) {
  try { localStorage.setItem(SYNC_KEY, pairing); } catch { /* Fall back to this visit only. */ }
  history.replaceState(null, "", location.pathname + location.search);
}
let secret = pairing || readSecret();
const syncListeners = new Set();
const syncState = { enabled: validSecret(secret), lastFetch: 0, remoteAt: 0, error: "", busy: false };
const changed = () => { for (const fn of syncListeners) fn(); };
let view = null, lastPull = 0;
async function pull() {
  if (!validSecret(secret) || syncState.busy) return;
  syncState.busy = true; changed();
  try {
    const { id, token, key } = await deriveSync(secret);
    const base = location.origin === SYNC_ORIGIN ? "" : SYNC_ORIGIN;
    const response = await fetch(`${base}/api/sync/${id}`, { headers: { "x-sync-token": token }, cache: "no-store" });
    if (response.status === 404) throw new Error("同期データがまだありません。パソコンで「今すぐ同期」を押してください");
    if (!response.ok) throw new Error(`同期データを取得できません（${response.status}）`);
    const { backup, at } = await decryptBackup(await response.text(), key);
    const stored = await readStored();
    if (!stored || stored.syncedAt !== at) {
      await writeStored({ ...parseBackup(JSON.stringify(backup)), importedAt: Date.now(), syncedAt: at });
      await view?.reload();
    }
    Object.assign(syncState, { lastFetch: Date.now(), remoteAt: at, error: "" });
  } catch (error) {
    syncState.error = error?.message || "同期できませんでした";
  } finally { lastPull = Date.now(); syncState.busy = false; changed(); }
}
source.sync = {
  status: () => syncState,
  onChange: (fn) => syncListeners.add(fn),
  now: () => pull(),
  async disable() {
    secret = "";
    try { localStorage.removeItem(SYNC_KEY); } catch { /* Nothing stored. */ }
    Object.assign(syncState, { enabled: false, error: "", lastFetch: 0, remoteAt: 0 });
    changed();
  },
};
view = mountViewer(document, source, { useHistory: true });
pull();
// Refresh when the app comes back to the foreground (at most every 20s).
document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastPull > 20000) pull(); });

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost"))
  navigator.serviceWorker.register("sw.js").catch(() => {});
