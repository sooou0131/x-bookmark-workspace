// Violentmonkey acknowledges GM.setValue before every tab has received the
// updated value in its local GM cache. Keep only a revision and timestamp in
// origin IndexedDB; all folders and posts remain in Violentmonkey storage.
const startedAt = Date.now();
const storeName = "checkpoint";
const key = "last-write";
let connection;

function openStore() {
  return (connection ??= new Promise((resolve) => {
    const request = indexedDB.open("x-bookmark-workspace-revisions", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => resolve(null);
  }));
}

async function accessCheckpoint(value) {
  try {
    const db = await openStore();
    if (!db) return null;
    const tx = db.transaction(storeName, value ? "readwrite" : "readonly");
    const store = tx.objectStore(storeName);
    const request = value ? store.put(value, key) : store.get(key);
    return await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

export function recordRevision(revision, committedAt) {
  return accessCheckpoint({ revision, committedAt });
}

// Called with the write lock held. A loaded tab waits for its cache to catch
// up rather than saving over another tab's newer backup.
export async function readForWrite(getSaved) {
  const checkpoint = await accessCheckpoint();
  let saved = await getSaved();
  if (
    typeof checkpoint?.revision !== "string" ||
    !Number.isFinite(checkpoint.committedAt) ||
    checkpoint.committedAt > Date.now() + 5000 ||
    // A fresh page's initial VM snapshot can supersede a leftover marker
    // after the script was removed, reinstalled or edited outside this page.
    startedAt - checkpoint.committedAt > 5000
  ) return saved;
  const current = () =>
    saved?.revision === checkpoint.revision ||
    saved?.committedAt > checkpoint.committedAt;
  const deadline = performance.now() + 2000;
  while (!current()) {
    if (performance.now() >= deadline)
      throw new Error("別のタブの保存を同期できませんでした。Xのタブを再読み込みしてからお試しください");
    await new Promise((resolve) => setTimeout(resolve, 25));
    saved = await getSaved();
  }
  return saved;
}
