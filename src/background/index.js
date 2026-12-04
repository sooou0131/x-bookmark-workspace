import * as db from "./database.js";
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
  getEnabled: async () => (await browser.storage.local.get("xbwEnabled")).xbwEnabled !== false,
  setEnabled: async (m) => {
    await browser.storage.local.set({ xbwEnabled: m.enabled !== false });
    return m.enabled !== false;
  },
  openManager: ({ folderId, folderAction }) => {
    const url = new URL(browser.runtime.getURL("manager.html"));
    if (typeof folderId === "string") url.searchParams.set("folder", folderId);
    if (["edit", "delete"].includes(folderAction))
      url.searchParams.set("action", folderAction);
    return browser.tabs.create({ url: url.href });
  },
  getMode: async (_m, sender) => {
    const key = `mode:${sender.tab?.id}`;
    return Boolean((await browser.storage.session.get(key))[key]);
  },
  setMode: async (m, sender) => {
    if (!sender.tab?.id) return;
    const key = `mode:${sender.tab.id}`;
    await browser.storage.session.set({ [key]: Boolean(m.active) });
  },
};
const readOnly = new Set([
  "snapshot",
  "exportBackup",
  "openManager",
  "getMode",
  "setMode",
  "getEnabled",
  "setEnabled",
]);
browser.runtime.onMessage.addListener((message, sender) => {
  if (
    !message ||
    message.channel !== "xbw" ||
    !Object.hasOwn(handlers, message.type)
  )
    return undefined;
  return (async () => {
    try {
      const data = await handlers[message.type](message, sender);
      let revision;
      if (!readOnly.has(message.type)) {
        revision = Date.now() + Math.random();
        await browser.storage.local
          .set({ xbwRevision: revision })
          .catch((error) => console.error("更新通知に失敗しました", error));
      }
      return { ok: true, data, revision };
    } catch (error) {
      console.error("X Bookmark Workspace:", error);
      return { ok: false, error: error?.message || "処理に失敗しました" };
    }
  })();
});
browser.action.onClicked.addListener(() => {
  browser.tabs.create({ url: browser.runtime.getURL("manager.html") });
});
if (browser.tabs.onRemoved)
  browser.tabs.onRemoved.addListener((tabId) => {
    browser.storage.session.remove(`mode:${tabId}`).catch(() => {});
  });
