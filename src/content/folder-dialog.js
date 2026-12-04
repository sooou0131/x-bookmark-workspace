import { safeMediaUrl, safePostUrl } from "../shared/defaults.js";
import { folderFields, readFolderFields } from "../shared/folder-fields.js";
import { escapeHTML as esc, icon } from "../shared/icons.js";
import { POST_VIEWS, postMedia, mediaEntries, mediaGallery, setupMediaViewer } from "../shared/media-view.js";

const postViews = POST_VIEWS;
const batchSize = 50;
const date = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });
const cancelButton = '<button type="button" class="form-cancel" data-folder-dialog="close">キャンセル</button>';

function savedPost(post, view) {
  const image = safeMediaUrl(post.image);
  const avatar = safeMediaUrl(post.avatar);
  const url = safePostUrl(post.url);
  const timestamp = new Date(post.savedAt);
  const saved = Number.isNaN(timestamp.valueOf()) ? "" : date.format(timestamp);
  return `<article class="folder-saved-post">
    <div class="folder-post-head">${avatar ? `<img class="folder-avatar" src="${esc(avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="folder-avatar" aria-hidden="true">${esc((post.author || post.handle || "X").slice(0, 1))}</span>`}<div class="folder-post-identity"><strong>${esc(post.author || post.handle || "ポスト")}</strong>${post.handle ? `<span class="post-handle">${esc(post.handle)}</span>` : ""}</div>${saved ? `<span class="folder-post-date">${esc(saved)}</span>` : ""}</div>
    <div class="folder-post-body"><p>${esc(post.text || (image ? "画像付きのポスト" : "本文なし"))}</p>
    ${view !== "list" ? postMedia(post) : ""}
    ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">元のポストを開く ${icon("external", 14)}</a>` : ""}
    </div>
  </article>`;
}

export function setupFolderDialog({ root, getData, count, send, refresh, toast }) {
  const dialog = root.getElementById("folder-dialog");
  let folderId = null;
  let floating = false;
  let busy = false;
  let view = "feed";
  let limit = batchSize;
  let visiblePosts = [];
  const viewer = setupMediaViewer(root, () => mediaEntries(visiblePosts));

  function renderPosts() {
    const list = dialog.querySelector(".folder-saved-posts");
    if (!list) return;
    const search = dialog.querySelector("#folder-post-search").value.trim().toLocaleLowerCase("ja-JP");
    const posts = getData().posts
      .filter((post) => post.folderId === folderId && (
        !search || `${post.author} ${post.handle} ${post.text}`.toLocaleLowerCase("ja-JP").includes(search)
      ))
      .sort((a, b) => b.savedAt - a.savedAt);
    visiblePosts = posts;
    const entries = view === "media" ? mediaEntries(posts) : [];
    list.dataset.view = view;
    list.innerHTML = view === "media" ? mediaGallery(entries.slice(0, limit)) : posts.length
      ? posts.slice(0, limit).map((post) => savedPost(post, view)).join("")
      : `<p class="folder-dialog-note">${search ? "一致するポストがありません" : "保存済みのポストはありません"}</p>`;
    dialog.querySelector('[data-folder-dialog="more"]').hidden = (view === "media" ? entries.length : posts.length) <= limit;
  }

  function open(id, action = "open") {
    const { folders, settings } = getData();
    const folder = folders.find((entry) => entry.id === id);
    if (!folder || dialog.open) return;
    folderId = id;
    floating = Boolean(root.activeElement?.hasAttribute("data-floating"));
    const total = count(id);
    const countLabel = `${total.toLocaleString("ja-JP")}件`;
    const name = esc(folder.name);
    if (action === "edit") {
      dialog.innerHTML = `<h2 id="folder-dialog-title">フォルダを編集</h2>
        <form id="folder-inline-form">
          <div class="folder-edit-fields">${folderFields(folder, settings)}</div>
          <p class="folder-dialog-error" role="alert" hidden></p>
          <div class="new-form-actions folder-dialog-actions">${cancelButton}<button type="submit" class="form-submit">保存</button></div>
        </form>`;
    } else if (action === "delete") {
      dialog.innerHTML = `<h2 id="folder-dialog-title">「${name}」を削除</h2>
        <p class="folder-dialog-note">${total ? `保存した${countLabel}のポストを未分類に移して残すか、フォルダと一緒に削除できます。` : "このフォルダは空です。"}</p>
        <p class="folder-dialog-error" role="alert" hidden></p>
        <div class="new-form-actions folder-dialog-actions">${cancelButton}
          ${total ? '<button type="button" class="form-danger" data-action="delete-folder-posts">ポストも削除</button><button type="button" class="form-submit" data-action="delete-folder-inbox">未分類に移動して削除</button>' : '<button type="button" class="form-danger" data-action="delete-folder-inbox">削除</button>'}
        </div>`;
    } else {
      view = settings.postView;
      limit = batchSize;
      dialog.innerHTML = `<div class="folder-dialog-head">
        <h2 id="folder-dialog-title">${name}</h2>
        <button type="button" class="icon-button" data-folder-dialog="close" aria-label="閉じる" title="閉じる">${icon("close", 18)}</button>
      </div>
      <p class="folder-dialog-note">${countLabel}のポスト</p>
      <div class="folder-post-tools">
        <input type="search" id="folder-post-search" placeholder="ポストを検索" aria-label="ポストを検索">
        <div class="segmented" aria-label="ポストの表示方法">${postViews.map(([value, label, graphic]) => `<button type="button" data-folder-post-view="${value}" aria-label="${label}" title="${label}" aria-pressed="${value === view}">${icon(graphic, 16)}</button>`).join("")}</div>
      </div>
      <div class="folder-saved-posts"></div>
      <button type="button" class="text-button" data-folder-dialog="more" hidden>さらに表示</button>`;
      renderPosts();
    }
    dialog.classList.toggle("folder-dialog-view", action !== "edit" && action !== "delete");
    dialog.showModal();
    dialog.querySelector(action === "edit" ? "#folder-name" : '[data-folder-dialog="close"]')?.focus();
  }

  async function mutate(type, payload, message) {
    if (busy) return;
    busy = true;
    const controls = Array.from(dialog.querySelectorAll("button, input, select"));
    controls.forEach((control) => { control.disabled = true; });
    dialog.setAttribute("aria-busy", "true");
    const error = dialog.querySelector(".folder-dialog-error");
    error.hidden = true;
    try {
      await send(type, payload);
      await refresh();
      dialog.close();
      toast(message);
    } catch (err) {
      error.textContent = err.message || "操作を完了できませんでした";
      error.hidden = false;
    } finally {
      busy = false;
      dialog.removeAttribute("aria-busy");
      controls.forEach((control) => { control.disabled = false; });
    }
  }

  dialog.addEventListener("submit", (event) => {
    if (event.target.id !== "folder-inline-form") return;
    event.preventDefault();
    if (!busy) void mutate("updateFolder", { id: folderId, changes: readFolderFields(event.target) }, "フォルダを更新しました");
  });
  dialog.addEventListener("click", (event) => {
    if (busy) return;
    const button = event.target.closest?.("button");
    if (!button) return;
    if (button.dataset.folderDialog === "close") dialog.close();
    else if (button.dataset.folderDialog === "more") {
      limit += batchSize;
      renderPosts();
    } else if (button.dataset.folderPostView) {
      const next = button.dataset.folderPostView;
      if (!postViews.some(([value]) => value === next) || view === next) return;
      view = next;
      limit = batchSize;
      for (const item of dialog.querySelectorAll("[data-folder-post-view]"))
        item.setAttribute("aria-pressed", String(item === button));
      renderPosts();
      void send("saveSettings", { settings: { postView: next } }).then(refresh).catch((error) => toast(error.message));
    } else if (["delete-folder-inbox", "delete-folder-posts"].includes(button.dataset.action)) {
      const disposition = button.dataset.action === "delete-folder-inbox" ? "inbox" : "delete";
      void mutate("deleteFolder", { id: folderId, disposition }, "フォルダを削除しました");
    }
  });
  dialog.addEventListener("input", (event) => {
    if (event.target.id === "folder-post-search") {
      limit = batchSize;
      renderPosts();
    }
  });
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    viewer.close();
    const area = floating ? ".free-stage" : ".folder-scroll";
    const target = folderId && root.querySelector(`${area} [data-folder="${CSS.escape(folderId)}"]`);
    const fallback = root.querySelector('[data-action="new"]:not([hidden])') || root.querySelector('[data-action="manager"]');
    (root.host.dataset.enabled === "false" ? root.querySelector(".workspace-toggle") : target?.getClientRects().length ? target : fallback)?.focus({ preventScroll: true });
    dialog.replaceChildren();
    folderId = null;
  });
  return { open, refreshPosts: renderPosts, get visible() { return dialog.open || viewer.visible; } };
}
