import {
  DEFAULT_SETTINGS,
  INBOX,
  cleanSettings,
  normalizePost,
  postKey,
  safeText,
  COLORS,
  FOLDER_SIZE_LIMITS,
} from "../shared/defaults.js";
import { mediaForPost, mergeMedia } from "../shared/media-model.js";
const DB_NAME = "x-bookmark-workspace";
const DB_VERSION = 1;
const request = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () =>
      reject(tx.error || new Error("保存処理が中断されました"));
  });
let connection;
let databaseEngine = globalThis.indexedDB;
export function setDatabaseEngine(engine) {
  if (connection) throw new Error("データベース開始後は保存先を変更できません");
  databaseEngine = engine;
}
export async function openDatabase() {
  if (connection) return connection;
  connection = await new Promise((resolve, reject) => {
    const req = databaseEngine.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      if (!db.objectStoreNames.contains("folders"))
        db.createObjectStore("folders", { keyPath: "id" });
      if (!db.objectStoreNames.contains("posts")) {
        const posts = db.createObjectStore("posts", { keyPath: "key" });
        posts.createIndex("folderId", "folderId");
        posts.createIndex("postId", "id");
        posts.createIndex("savedAt", "savedAt");
      }
      if (!db.objectStoreNames.contains("settings"))
        db.createObjectStore("settings", { keyPath: "key" });
      const now = Date.now();
      if (event.oldVersion === 0)
        req.transaction.objectStore("folders").put({
          id: "starter",
          name: "保存",
          color: COLORS[0],
          createdAt: now,
          updatedAt: now,
          order: 0,
          position: null,
          size: 100,
          icon: "classic",
        });
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => {
        req.result.close();
        connection = null;
      };
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () =>
      reject(new Error("別のタブがデータベースの更新を妨げています"));
  });
  return connection;
}
async function transact(stores, mode, operation) {
  const db = await openDatabase();
  const tx = db.transaction(stores, mode);
  const done = finished(tx);
  try {
    const result = await operation(tx);
    await done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {}
    await done.catch(() => {});
    throw error;
  }
}
const foldersStore = (tx) => tx.objectStore("folders");
const postsStore = (tx) => tx.objectStore("posts");
function cleanFolder(input, existing = {}) {
  const name = safeText(input.name ?? existing.name, 100).trim();
  if (!name) throw new Error("フォルダ名を入力してください");
  const color = /^#[0-9a-f]{6}$/i.test(input.color ?? "")
    ? input.color
    : existing.color || COLORS[0];
  const size = Number.isFinite(Number(input.size))
    ? Math.max(FOLDER_SIZE_LIMITS[0], Math.min(FOLDER_SIZE_LIMITS[1], Number(input.size)))
    : existing.size || 100;
  let position = existing.position ?? null;
  if (input.position === null) position = null;
  else if (
    input.position &&
    Number.isFinite(input.position.x) &&
    Number.isFinite(input.position.y)
  )
    position = {
      x: Math.max(0, Math.min(1, input.position.x)),
      y: Math.max(0, Math.min(1, input.position.y)),
    };
  return {
    ...existing,
    name,
    color,
    size,
    position,
    icon: ["classic", "outline"].includes(input.icon)
      ? input.icon
      : existing.icon || "classic",
  };
}
async function mustFolder(tx, id) {
  if (id === INBOX) return null;
  const folder = await request(foldersStore(tx).get(id));
  if (!folder) throw new Error("保存先のフォルダが見つかりません");
  return folder;
}
async function touchFolder(tx, folder, now) {
  if (folder) foldersStore(tx).put({ ...folder, updatedAt: now });
}
export async function snapshot() {
  return transact(["folders", "posts", "settings"], "readonly", async (tx) => {
    const [folders, posts, setting] = await Promise.all([
      request(foldersStore(tx).getAll()),
      request(postsStore(tx).getAll()),
      request(tx.objectStore("settings").get("preferences")),
    ]);
    return {
      folders: folders.sort(
        (a, b) => a.order - b.order || a.createdAt - b.createdAt,
      ),
      posts,
      settings: cleanSettings(setting?.value),
    };
  });
}
export async function createFolder(input) {
  return transact(["folders"], "readwrite", async (tx) => {
    const all = await request(foldersStore(tx).getAll());
    const now = Date.now();
    const f = cleanFolder(input, {
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      order: all.length
        ? all.reduce((max, folder) => Math.max(max, folder.order || 0), 0) + 1
        : 0,
      position: null,
      size: 100,
      icon: "classic",
    });
    foldersStore(tx).put(f);
    return f;
  });
}
export async function updateFolder(id, changes) {
  return transact(["folders"], "readwrite", async (tx) => {
    const folder = await mustFolder(tx, id);
    if (!folder) throw new Error("このフォルダは変更できません");
    const updated = cleanFolder(changes, folder);
    updated.updatedAt = Date.now();
    foldersStore(tx).put(updated);
    return updated;
  });
}
export async function reorderFolder(id, direction) {
  return transact(["folders"], "readwrite", async (tx) => {
    const all = (await request(foldersStore(tx).getAll())).sort(
      (a, b) => a.order - b.order || a.createdAt - b.createdAt,
    );
    const from = all.findIndex((f) => f.id === id);
    if (from < 0) throw new Error("フォルダが見つかりません");
    const to = Math.max(
      0,
      Math.min(all.length - 1, from + (direction < 0 ? -1 : 1)),
    );
    const [item] = all.splice(from, 1);
    all.splice(to, 0, item);
    all.forEach((f, i) => foldersStore(tx).put({ ...f, order: i }));
  });
}
export async function duplicateFolder(id) {
  return transact(["folders", "posts"], "readwrite", async (tx) => {
    const original = await mustFolder(tx, id);
    if (!original) throw new Error("フォルダが見つかりません");
    const all = await request(foldersStore(tx).getAll());
    const now = Date.now();
    const folder = {
      ...original,
      id: crypto.randomUUID(),
      name: safeText(`${original.name} のコピー`, 100),
      createdAt: now,
      updatedAt: now,
      position: null,
      order:
        all.reduce((max, folder) => Math.max(max, folder.order || 0), 0) + 1,
    };
    foldersStore(tx).put(folder);
    const posts = await request(postsStore(tx).index("folderId").getAll(id));
    for (const post of posts)
      postsStore(tx).put({
        ...post,
        key: postKey(folder.id, post.id),
        folderId: folder.id,
      });
    return folder;
  });
}
export async function deleteFolder(id, disposition) {
  if (!["inbox", "delete"].includes(disposition))
    throw new Error("ポストの扱いを選択してください");
  return transact(["folders", "posts"], "readwrite", async (tx) => {
    const folder = await mustFolder(tx, id);
    if (!folder) throw new Error("このフォルダは削除できません");
    const posts = await request(postsStore(tx).index("folderId").getAll(id));
    for (const post of posts) {
      if (disposition === "inbox") {
        const key = postKey(INBOX, post.id);
        const previous = await request(postsStore(tx).get(key));
        if (!previous || previous.savedAt < post.savedAt)
          postsStore(tx).put({ ...post, key, folderId: INBOX });
      }
      postsStore(tx).delete(post.key);
    }
    foldersStore(tx).delete(id);
    return { folder, posts };
  });
}
export async function savePost(folderId, raw, options = {}) {
  const post = normalizePost(raw);
  const now = Date.now();
  return transact(["folders", "posts"], "readwrite", async (tx) => {
    const folder = await mustFolder(tx, folderId);
    const key = postKey(folderId, post.id);
    const previous = await request(postsStore(tx).get(key));
    const saved = { ...post, key, folderId, savedAt: now };
    postsStore(tx).put(saved);
    await touchFolder(tx, folder, now);
    if (options.sourceKey && options.sourceKey !== key)
      postsStore(tx).delete(options.sourceKey);
    return { saved, previous: previous || null };
  });
}
export async function undoSave(saved, previous) {
  return transact(["posts"], "readwrite", async (tx) => {
    const current = await request(postsStore(tx).get(saved.key));
    if (!current || current.savedAt !== saved.savedAt)
      throw new Error("保存後に変更されたため、元に戻せません");
    if (previous) postsStore(tx).put(previous);
    else postsStore(tx).delete(saved.key);
  });
}
export async function enrichMedia(rawPosts) {
  const incoming = new Map((Array.isArray(rawPosts) ? rawPosts : []).slice(0, 200)
    .map(normalizePost).map((post) => [post.id, post]));
  return transact(["posts"], "readwrite", async (tx) => {
    const posts = await request(postsStore(tx).getAll());
    let changed = 0;
    for (const post of posts) {
      const fresh = incoming.get(post.id);
      if (!fresh?.media.length) continue;
      const media = mergeMedia(mediaForPost(post), fresh.media);
      if (JSON.stringify(media) === JSON.stringify(post.media)) continue;
      postsStore(tx).put({ ...post, media });
      changed++;
    }
    return changed;
  });
}
export async function deletePost(key) {
  return transact(["posts", "folders"], "readwrite", async (tx) => {
    const post = await request(postsStore(tx).get(key));
    if (!post) throw new Error("ポストが見つかりません");
    postsStore(tx).delete(key);
    const folder = await mustFolder(tx, post.folderId);
    await touchFolder(tx, folder, Date.now());
    return post;
  });
}
export async function restorePost(post) {
  return transact(["posts", "folders"], "readwrite", async (tx) => {
    await mustFolder(tx, post.folderId);
    const key = postKey(post.folderId, normalizePost(post).id);
    const exists = await request(postsStore(tx).get(key));
    if (exists) throw new Error("同じポストが既に保存されています");
    postsStore(tx).put({
      ...normalizePost(post),
      key,
      folderId: post.folderId,
      savedAt: post.savedAt,
    });
  });
}
export async function importVisible(items) {
  const valid = [];
  for (const raw of items) {
    try {
      valid.push(normalizePost(raw));
    } catch {}
  }
  return transact(["posts"], "readwrite", async (tx) => {
    let count = 0;
    for (const p of valid) {
      const found = await request(postsStore(tx).index("postId").getKey(p.id));
      if (found) continue;
      postsStore(tx).put({
        ...p,
        key: postKey(INBOX, p.id),
        folderId: INBOX,
        savedAt: Date.now(),
      });
      count++;
    }
    return count;
  });
}
export async function saveSettings(values) {
  return transact(["settings"], "readwrite", async (tx) => {
    const current = await request(
      tx.objectStore("settings").get("preferences"),
    );
    const settings = cleanSettings({
      ...DEFAULT_SETTINGS,
      ...current?.value,
      ...values,
    });
    tx.objectStore("settings").put({ key: "preferences", value: settings });
    return settings;
  });
}
export async function resetLayout() {
  return transact(["folders", "settings"], "readwrite", async (tx) => {
    const folders = await request(foldersStore(tx).getAll());
    for (const f of folders)
      foldersStore(tx).put({ ...f, position: null, size: 100 });
    const current = await request(
      tx.objectStore("settings").get("preferences"),
    );
    const value = cleanSettings({
      ...current?.value,
      folderView: DEFAULT_SETTINGS.folderView,
      gridGap: 12,
      folderSize: 100,
      autoSize: true,
    });
    tx.objectStore("settings").put({ key: "preferences", value });
  });
}
export async function exportBackup() {
  return {
    format: "x-bookmark-workspace",
    version: 1,
    exportedAt: new Date().toISOString(),
    ...(await snapshot()),
  };
}
export async function restoreBackup(input) {
  if (
    !input ||
    input.format !== "x-bookmark-workspace" ||
    input.version !== 1 ||
    !Array.isArray(input.folders) ||
    !Array.isArray(input.posts)
  )
    throw new Error("対応していないバックアップ形式です");
  const ids = new Set();
  const folders = input.folders.map((f, i) => {
    if (
      typeof f.id !== "string" ||
      !f.id ||
      f.id === INBOX ||
      ids.has(f.id) ||
      f.id.length > 100
    )
      throw new Error("フォルダIDが不正か重複しています");
    ids.add(f.id);
    return cleanFolder(f, {
      id: f.id,
      createdAt: Number(f.createdAt) || Date.now(),
      updatedAt: Number(f.updatedAt) || Date.now(),
      order: i,
      position: null,
      size: 100,
      icon: "classic",
    });
  });
  const seen = new Set();
  const posts = input.posts.map((p) => {
    const post = normalizePost(p);
    if (p.folderId !== INBOX && !ids.has(p.folderId))
      throw new Error("存在しないフォルダを参照するポストがあります");
    const key = postKey(p.folderId, post.id);
    if (seen.has(key))
      throw new Error("同じフォルダに重複したポストがあります");
    seen.add(key);
    return {
      ...post,
      key,
      folderId: p.folderId,
      savedAt: Number(p.savedAt) || Date.now(),
    };
  });
  return transact(["folders", "posts", "settings"], "readwrite", async (tx) => {
    foldersStore(tx).clear();
    postsStore(tx).clear();
    tx.objectStore("settings").clear();
    folders.forEach((f) => foldersStore(tx).put(f));
    posts.forEach((p) => postsStore(tx).put(p));
    tx.objectStore("settings").put({
      key: "preferences",
      value: cleanSettings(input.settings),
    });
    return { folders: folders.length, posts: posts.length };
  });
}
export async function movePost(key, destination) {
  return transact(["posts", "folders"], "readwrite", async (tx) => {
    const source = await request(postsStore(tx).get(key));
    if (!source) throw new Error("移動するポストが見つかりません");
    const folder = await mustFolder(tx, destination);
    const sourceFolder = await mustFolder(tx, source.folderId);
    const targetKey = postKey(destination, source.id);
    const previous = await request(postsStore(tx).get(targetKey));
    const now = Date.now();
    const saved = {
      ...source,
      key: targetKey,
      folderId: destination,
      savedAt: now,
    };
    postsStore(tx).put(saved);
    if (targetKey !== key) postsStore(tx).delete(key);
    await touchFolder(tx, folder, now);
    await touchFolder(tx, sourceFolder, now);
    return { source, saved, previous: previous || null };
  });
}
export async function undoMove({ source, saved, previous }) {
  return transact(["posts", "folders"], "readwrite", async (tx) => {
    await mustFolder(tx, source.folderId);
    const current = await request(postsStore(tx).get(saved.key));
    if (!current || current.savedAt !== saved.savedAt)
      throw new Error("移動後に変更されたため、元に戻せません");
    if (
      source.key !== saved.key &&
      (await request(postsStore(tx).get(source.key)))
    )
      throw new Error("元の場所に同じポストがあるため、元に戻せません");
    if (previous) postsStore(tx).put(previous);
    else postsStore(tx).delete(saved.key);
    postsStore(tx).put(source);
  });
}
