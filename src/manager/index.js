import { createThemeSync } from "../shared/theme.js";
import { runtime } from "../shared/runtime.js";
import {
  DEFAULT_SETTINGS,
  INBOX,
  GLOBAL_FOLDER_SIZE_LIMITS,
  HOLD_DURATIONS,
} from "../shared/defaults.js";
import { folderFields, readFolderFields } from "../shared/folder-fields.js";
import { icon, folderArt, escapeHTML as esc } from "../shared/icons.js";
import { POST_VIEWS, postMedia, mediaEntries, mediaGallery, setupMediaViewer } from "../shared/media-view.js";
const ownRevisions = new Set();
let pendingWrites = 0;
const send = async (type, payload = {}) => {
  const mutating = ![
    "snapshot",
    "exportBackup",
    "getMode",
    "setMode",
    "openManager",
  ].includes(type);
  if (mutating) pendingWrites++;
  try {
    const r = await runtime.runtime.sendMessage({
      channel: "xbw",
      type,
      ...payload,
    });
    if (!r?.ok) throw new Error(r?.error || "処理に失敗しました");
    if (r.revision) {
      ownRevisions.add(r.revision);
      if (ownRevisions.size > 50)
        ownRevisions.delete(ownRevisions.values().next().value);
    }
    return r.data;
  } finally {
    if (mutating) pendingWrites--;
  }
};
const uiRoot = globalThis.__xbwManagerRoot || document;
const app = uiRoot.getElementById("app");
let state = { folders: [], posts: [], settings: { ...DEFAULT_SETTINGS } },
  selected = "all",
  query = "",
  folderQuery = "",
  sort = "new",
  limit = 100,
  dialog = "",
  dialogData = null,
  toastValue = null,
  toastId = 0,
  loadToken = 0,
  countsByFolder = new Map(),
  needsRefresh = false;
const themeTarget = uiRoot instanceof ShadowRoot ? uiRoot.host : document.documentElement;
const theme = createThemeSync(themeTarget, () => state.settings, { source: uiRoot instanceof ShadowRoot });
const dateFmt = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "short",
  day: "numeric",
});
const formatDate = (n) => {
  try {
    return dateFmt.format(new Date(n));
  } catch {
    return "日付不明";
  }
};
const folderName = (id) =>
  id === INBOX
    ? "未分類"
    : state.folders.find((f) => f.id === id)?.name || "フォルダ";
const count = (id) => countsByFolder.get(id) || 0;
const buttonIcon = (name, label, action, extra = "") =>
  `<button type="button" class="icon-button" aria-label="${label}" title="${label}" data-action="${action}" ${extra}>${icon(name, 18)}</button>`;
function navItem(id, label, iconName, n) {
  return `<button type="button" class="nav-item ${selected === id ? "selected" : ""}" data-nav="${esc(id)}" data-drop="${esc(id)}" ${selected === id ? 'aria-current="page"' : ""}><span class="nav-icon">${icon(iconName, 18)}</span><span class="nav-label">${esc(label)}</span><span class="nav-count">${n.toLocaleString("ja-JP")}</span></button>`;
}
function sidebar() {
  const folders = state.folders.filter((f) =>
    f.name
      .toLocaleLowerCase("ja-JP")
      .includes(folderQuery.toLocaleLowerCase("ja-JP")),
  );
  return `<aside class="sidebar"><div class="brand"><span class="brand-mark">${icon("bookmark", 20)}</span><div class="brand-copy"><div class="brand-name">Bookmark Workspace</div><div class="brand-sub">Xのポストを、自分の場所に</div></div></div><nav class="nav" aria-label="ブックマーク"><div style="width:100%">${navItem("all", "すべてのポスト", "bookmark", state.posts.length)}${navItem(INBOX, "未分類", "inbox", count(INBOX))}</div></nav><div class="section-label"><span>フォルダ</span>${buttonIcon("plus", "フォルダを作成", "new-folder")}</div><div class="folder-search"><input id="folder-search" type="search" value="${esc(folderQuery)}" placeholder="フォルダを検索" aria-label="フォルダを検索"></div><div class="folder-nav">${folders.map((f) => `<div class="folder-row">${navItem(f.id, f.name, "folder", count(f.id))}<button type="button" class="icon-button folder-more" aria-label="${esc(f.name)}の操作" title="フォルダの操作" data-action="folder-menu" data-id="${esc(f.id)}">${icon("more", 18)}</button></div>`).join("") || '<div class="sidebar-note">フォルダがありません</div>'}</div><div class="sidebar-bottom"><button type="button" class="nav-item ${selected === "settings" ? "selected" : ""}" data-nav="settings"><span class="nav-icon">${icon("settings", 18)}</span><span class="nav-label">設定</span></button><div class="sidebar-note">データはこのブラウザに保存されます</div></div></aside>`;
}
function filtered() {
  let rows =
    selected === "all"
      ? state.posts
      : state.posts.filter((p) => p.folderId === selected);
  const q = query.trim().toLocaleLowerCase("ja-JP");
  if (q)
    rows = rows.filter((p) =>
      `${p.author}\n${p.handle}\n${p.text}\n${folderName(p.folderId)}`
        .toLocaleLowerCase("ja-JP")
        .includes(q),
    );
  return [...rows].sort((a, b) =>
    sort === "new" ? b.savedAt - a.savedAt : a.savedAt - b.savedAt,
  );
}
function title() {
  return selected === "all"
    ? "すべてのポスト"
    : selected === INBOX
      ? "未分類"
      : state.folders.find((f) => f.id === selected)?.name || "すべてのポスト";
}
function topbar() {
  if (selected === "settings")
    return `<header class="topbar"><div class="breadcrumb"><div class="breadcrumbs-small">Bookmark Workspace</div><div class="title-row"><h1 class="page-title">設定</h1></div></div></header>`;
  const views = POST_VIEWS
    .map(
      ([value, label, ic]) =>
        `<button type="button" aria-label="${label}" title="${label}" aria-pressed="${state.settings.postView === value}" data-view="${value}">${icon(ic, 17)}</button>`,
    )
    .join("");
  return `<header class="topbar"><div class="breadcrumb"><div class="breadcrumbs-small">ブックマーク</div><div class="title-row"><h1 class="page-title">${esc(title())}</h1><span class="title-count">${filtered().length.toLocaleString("ja-JP")}件</span></div></div><div class="top-actions"><label class="search-field">${icon("search", 17)}<input id="post-search" type="search" value="${esc(query)}" placeholder="ポストを検索" aria-label="ポストを検索"></label><div class="segmented" aria-label="ポストの表示方法">${views}</div></div></header>`;
}
function avatar(p) {
  return p.avatar
    ? `<img class="avatar" src="${esc(p.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="avatar avatar-placeholder" aria-hidden="true">${esc((p.author || "?").slice(0, 1))}</span>`;
}
function postActions(p) {
  return buttonIcon(
    "more",
    "ポストの操作",
    "post-menu",
    `data-key="${esc(p.key)}"`,
  );
}
function postCard(p) {
  return `<article class="post-card" draggable="true" data-post="${esc(p.key)}"><div class="post-card-head">${avatar(p)}<div class="author"><strong>${esc(p.author || "投稿者")}</strong><span>${esc(p.handle || "X")}${p.postedAt ? `　${esc(formatDate(p.postedAt))}に投稿` : ""}</span></div><span class="post-more">${postActions(p)}</span></div>${p.text ? `<p class="post-text">${esc(p.text)}</p>` : ""}${postMedia(p)}<div class="post-meta"><span>${formatDate(p.savedAt)}に保存</span><span class="spacer"></span><span class="folder-chip">${esc(folderName(p.folderId))}</span><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" aria-label="元のポストを開く">${icon("external", 15)}</a></div></article>`;
}
function postRow(p) {
  return `<article class="post-row" draggable="true" data-post="${esc(p.key)}"><div class="row-author">${avatar(p)}<div class="author"><strong>${esc(p.author || "投稿者")}</strong><span>${esc(p.handle)}${p.postedAt ? `　${esc(formatDate(p.postedAt))}に投稿` : ""}</span></div></div><div class="row-text" title="${esc(p.text)}">${esc(p.text || "本文なし")}</div><div class="row-muted">${esc(folderName(p.folderId))}</div><div class="row-muted">${formatDate(p.savedAt)}</div>${postActions(p)}</article>`;
}
function postArea() {
  const rows = filtered();
  let inside;
  if (state.settings.postView === "media") {
    const entries = mediaEntries(rows);
    inside = mediaGallery(entries.slice(0, limit)) + (entries.length > limit ? `<div class="load-more"><button class="button" data-action="more-posts">さらに表示（残り${(entries.length - limit).toLocaleString("ja-JP")}件）</button></div>` : "");
  } else if (rows.length === 0) {
    inside = `<div class="empty-state"><div class="empty-art">${folderArt("#9fc5df")}</div><h2>${query ? "一致するポストがありません" : selected === INBOX ? "未分類のポストはありません" : "ここにポストを集めましょう"}</h2><p>${query ? "別のキーワードで検索してください。" : "Xでポストを長押しし、表示されたフォルダへドラッグすると保存できます。"}</p>${!state.folders.length ? '<button type="button" class="button primary" data-action="new-folder">フォルダを作成</button>' : ""}</div>`;
  } else {
    const visible = rows.slice(0, limit);
    const view = state.settings.postView;
    inside = `<div class="posts ${view}">${view === "list" ? '<div class="list-head"><span>投稿者</span><span>ポスト</span><span>フォルダ</span><span>保存日</span><span></span></div>' : ""}${visible.map(view === "list" ? postRow : postCard).join("")}</div>${rows.length > limit ? `<div class="load-more"><button class="button" data-action="more-posts">さらに表示（残り${(rows.length - limit).toLocaleString("ja-JP")}件）</button></div>` : ""}`;
  }
  return `<div class="content"><div class="content-header"><div class="content-intro"><h2>${state.settings.postView === "media" ? "保存したメディア" : selected === "all" ? "保存したポスト" : esc(title())}</h2><p>${state.settings.postView === "media" ? "写真・動画をクリックして開く" : selected === "all" ? "フォルダごとの保存をまとめて表示しています" : "ポストを左のフォルダにドラッグして移動できます"}</p></div><label class="sort">並び順 <select id="sort" aria-label="保存日時の並び順"><option value="new" ${sort === "new" ? "selected" : ""}>新しい順</option><option value="old" ${sort === "old" ? "selected" : ""}>古い順</option></select></label></div>${inside}</div>`;
}
const settingsSections = [
  [
    "整理モード",
    [
      ["holdMs", "ポストの長押し時間", "select", HOLD_DURATIONS.map((ms) => [ms, `${(ms / 1000).toLocaleString("ja-JP")}秒`])],
      ["backdropOpacity", "背景の暗さ", "range", 0, 80, 1, "%"],
      ["backdropBlur", "背景のぼかし", "range", 0, 20, 1, "px"],
      ["backdropColor", "背景の色", "color"],
      ["previewScale", "ポストの大きさ", "range", 80, 120, 5, "%"],
      ["previewShadow", "ポストの影", "range", 0, 60, 2, "px"],
      ["animationMs", "アニメーションの時間", "range", 0, 600, 20, "ms"],
      ["motionIntensity", "アニメーションの強さ", "range", 0, 100, 5, "%"],
      ["dropAnimation", "ドロップ時のアニメーション", "checkbox"],
      ["effects", "視覚効果を使う", "checkbox"],
      ["exitOnBlankClick", "空白部分のクリックで整理を終了", "checkbox"],
    ],
  ],
  [
    "フォルダ",
    [
      ["folderSize", "フォルダ全体の大きさ", "range", ...GLOBAL_FOLDER_SIZE_LIMITS, 5, "%"],
      ["folderOpacity", "フォルダの透明度", "range", 30, 100, 5, "%"],
      ["folderRadius", "選択枠の角丸", "range", 0, 24, 2, "px"],
      ["gridGap", "フォルダの間隔", "range", 4, 32, 2, "px"],
      ["autoSize", "フォルダ数に応じて自動調整", "checkbox"],
      [
        "folderIcon",
        "新規フォルダのアイコン",
        "select",
        [
          ["classic", "塗りつぶし"],
          ["outline", "アウトライン"],
        ],
      ],
      [
        "folderNames",
        "フォルダ名",
        "select",
        [
          ["always", "折り返して表示"],
          ["compact", "1行で表示"],
        ],
      ],
      [
        "folderView",
        "整理モードの表示",
        "select",
        [
          ["grid", "グリッド"],
          ["list", "リスト"],
          ["free", "自由配置"],
        ],
      ],
    ],
  ],
  [
    "表示",
    [
      [
        "theme",
        "テーマ",
        "select",
        [
          ["system", "Xに合わせる（自動）"],
          ["light", "ライト"],
          ["dark", "ダーク"],
        ],
      ],
      ["accent", "アクセントカラー", "color"],
      [
        "density",
        "表示密度",
        "select",
        [
          ["comfortable", "標準"],
          ["compact", "コンパクト"],
        ],
      ],
      ["fontSize", "文字の大きさ", "range", 12, 20, 1, "px"],
      ["panelOpacity", "パネルの透明度", "range", 55, 100, 5, "%"],
      [
        "postView",
        "ポストの表示",
        "select",
        [
          ["icons", "アイコン"],
          ["list", "リスト"],
          ["feed", "タイムライン"],
          ["media", "メディア"],
        ],
      ],
    ],
  ],
];
function settingRow(spec) {
  const [key, label, type, a, b, step, unit] = spec;
  const v = state.settings[key];
  let control = "";
  if (type === "range")
    control = `<input id="setting-${key}" data-setting="${key}" type="range" min="${a}" max="${b}" step="${step}" value="${v}"><output for="setting-${key}">${v}${unit}</output>`;
  if (type === "color")
    control = `<input id="setting-${key}" data-setting="${key}" type="color" value="${esc(v)}">`;
  if (type === "checkbox")
    control = `<input id="setting-${key}" data-setting="${key}" type="checkbox" ${v ? "checked" : ""}>`;
  if (type === "select")
    control = `<select id="setting-${key}" data-setting="${key}">${a.map(([val, text]) => `<option value="${val}" ${v === val ? "selected" : ""}>${text}</option>`).join("")}</select>`;
  return `<div class="setting-row"><label class="setting-title" for="setting-${key}">${label}</label><div class="setting-control">${control}</div></div>`;
}
function settingsPage() {
  return `<div class="content"><div class="settings-wrap"><div class="settings-intro"><h2>使い方に合わせて調整</h2><p>変更はすぐに保存され、開いているXの画面にも反映されます。</p></div>${settingsSections.map(([name, items]) => `<section class="settings-section"><h3>${name}</h3>${items.map(settingRow).join("")}</section>`).join("")}<section class="settings-section"><h3>データとバックアップ</h3><div class="settings-actions"><button class="button" data-action="export">${icon("download", 16)}バックアップを書き出す</button><button class="button" data-action="import-backup">${icon("upload", 16)}バックアップを復元</button><input id="backup-file" type="file" accept="application/json,.json" hidden></div><div class="settings-notice">データはブラウザ内に保存されます。X純正ブックマークとの同期は行いません。復元すると現在のデータは置き換わります。</div></section><section class="settings-section"><h3>配置</h3><div class="settings-actions"><button class="button" data-action="reset-layout">フォルダの配置をリセット</button><button class="button" data-action="reset-settings">設定を初期値に戻す</button></div></section></div></div>`;
}
function dialogMarkup() {
  if (!dialog) return "";
  let body = "";
  if (dialog === "folder-form") {
    const f = dialogData?.folder;
    body = `<form id="folder-form"><h2>${f ? "フォルダを編集" : "新しいフォルダ"}</h2><p>ポストを集める場所を作ります。</p>${folderFields(f, state.settings, true)}<div class="dialog-actions"><button type="button" class="button" data-action="dismiss">キャンセル</button><button type="submit" class="button primary">${f ? "保存" : "作成"}</button></div></form>`;
  } else if (dialog === "folder-menu") {
    const f = dialogData.folder;
    body = `<h2>${esc(f.name)}</h2><p>フォルダと中のポストを管理します。</p><div class="dialog-actions" style="justify-content:flex-start"><button class="button" data-action="edit-folder">${icon("edit", 16)}名前・色・サイズ</button><button class="button" data-action="duplicate-folder">${icon("copy", 16)}複製</button><button class="button" data-action="folder-up">${icon("arrowUp", 16)}上へ</button><button class="button" data-action="folder-down">${icon("arrowDown", 16)}下へ</button><button class="button" data-action="confirm-delete-folder">${icon("trash", 16)}削除</button><button class="button" data-action="dismiss">閉じる</button></div>`;
  } else if (dialog === "delete-folder") {
    const f = dialogData.folder,
      n = count(f.id);
    body = `<h2>「${esc(f.name)}」を削除</h2><p>このフォルダには${n.toLocaleString("ja-JP")}件のポストがあります。未分類に移動すると、保存したポストを残せます。</p><div class="dialog-actions"><button class="button" data-action="dismiss">キャンセル</button><button class="button danger" data-action="delete-folder-posts">ポストも削除</button><button class="button primary" data-action="delete-folder-inbox">未分類に移動して削除</button></div>`;
  } else if (dialog === "post-menu") {
    const p = dialogData.post;
    body = `<form id="move-form"><h2>ポストの操作</h2><p>${esc((p.text || p.author || "保存したポスト").slice(0, 150))}</p><label for="destination">移動先</label><select id="destination"><option value="${INBOX}">未分類</option>${state.folders.map((f) => `<option value="${esc(f.id)}" ${p.folderId === f.id ? "selected" : ""}>${esc(f.name)}</option>`).join("")}</select><div class="dialog-actions"><a class="button" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${icon("external", 16)}元のポスト</a><button type="button" class="button" data-action="delete-post">${icon("trash", 16)}削除</button><button type="button" class="button" data-action="dismiss">閉じる</button><button type="submit" class="button primary">移動</button></div></form>`;
  } else if (dialog === "restore") {
    body = `<h2>バックアップを復元</h2><p>現在のフォルダ、ポスト、設定はバックアップの内容に置き換わります。必要に応じて先に現在のバックアップを書き出してください。</p><div class="dialog-actions"><button class="button" data-action="dismiss">キャンセル</button><button class="button danger" data-action="confirm-restore">置き換えて復元</button></div>`;
  }
  return `<div class="dialog-shade"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">${body.replace("<h2>", '<h2 id="dialog-title">')}</section></div>`;
}
function render() {
  const focused = uiRoot.activeElement?.id;
  let selection = null;
  try {
    selection = [
      uiRoot.activeElement.selectionStart,
      uiRoot.activeElement.selectionEnd,
    ];
  } catch {}
  const mode = theme.update();
  app.innerHTML = `<div class="app-shell ${mode !== "light" ? "dark" : ""} ${state.settings.density === "compact" ? "compact" : ""} ${selected === "settings" ? "settings-view" : state.settings.postView === "media" ? "media-view" : state.settings.postView === "feed" ? "timeline-view" : "finder-view"}">${sidebar()}<main class="main">${topbar()}${selected === "settings" ? settingsPage() : postArea()}</main>${toastValue ? `<div class="toast" role="status"><span>${esc(toastValue.message)}</span>${toastValue.undo ? '<button data-action="undo">取り消す</button>' : ""}</div>` : ""}${dialogMarkup()}</div>`;
  if (focused) {
    const target = uiRoot.getElementById(focused);
    if (target) {
      target.focus();
      if (selection && target.setSelectionRange)
        try {
          target.setSelectionRange(...selection);
        } catch {}
    }
  }
  if (dialog === "folder-form") uiRoot.getElementById("folder-name")?.focus();
  else if (
    dialog &&
    !uiRoot.querySelector(".dialog")?.contains(uiRoot.activeElement)
  )
    uiRoot
      .querySelector(".dialog button,.dialog a,.dialog input,.dialog select")
      ?.focus();
}
async function refresh() {
  const token = ++loadToken;
  const result = await send("snapshot");
  if (token !== loadToken) return;
  state = result;
  needsRefresh = false;
  countsByFolder = new Map();
  for (const post of state.posts)
    countsByFolder.set(
      post.folderId,
      (countsByFolder.get(post.folderId) || 0) + 1,
    );
  if (
    !["all", "settings", INBOX].includes(selected) &&
    !state.folders.some((f) => f.id === selected)
  )
    selected = "all";
  render();
}
function flash(message, undo) {
  toastValue = { message, undo };
  uiRoot.querySelector(".toast")?.remove();
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = message;
  toast.append(text);
  if (undo) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = "undo";
    button.textContent = "取り消す";
    toast.append(button);
  }
  uiRoot.querySelector(".app-shell")?.append(toast);
  const id = ++toastId;
  setTimeout(() => {
    if (id === toastId) {
      toastValue = null;
      uiRoot.querySelector(".toast")?.remove();
    }
  }, 5000);
}
function closeDialog() {
  dialog = "";
  dialogData = null;
  render();
  if (needsRefresh) refresh().catch(console.error);
}
async function move(key, folderId) {
  const record = await send("movePost", { key, folderId });
  dialog = "";
  dialogData = null;
  await refresh();
  flash("ポストを移動しました", () => send("undoMove", { record }));
}
app.addEventListener("click", async (e) => {
  const el = e.target.closest("button,[data-nav]");
  if (!el) return;
  try {
    if (el.dataset.nav) {
      selected = el.dataset.nav;
      query = "";
      limit = 100;
      render();
      return;
    }
    if (el.dataset.view) {
      state.settings = await send("saveSettings", {
        settings: { postView: el.dataset.view },
      });
      render();
      return;
    }
    if (el.dataset.color) {
      uiRoot.getElementById("folder-color").value = el.dataset.color;
      document
        .querySelectorAll("[data-color]")
        .forEach((b) => b.setAttribute("aria-pressed", String(b === el)));
      return;
    }
    switch (el.dataset.action) {
      case "new-folder":
        dialog = "folder-form";
        dialogData = {};
        render();
        break;
      case "folder-menu":
        dialogData = {
          folder: state.folders.find((f) => f.id === el.dataset.id),
        };
        dialog = "folder-menu";
        render();
        break;
      case "edit-folder":
        dialog = "folder-form";
        render();
        break;
      case "duplicate-folder":
        await send("duplicateFolder", { id: dialogData.folder.id });
        dialog = "";
        dialogData = null;
        await refresh();
        flash("フォルダを複製しました");
        break;
      case "folder-up":
      case "folder-down":
        await send("reorderFolder", {
          id: dialogData.folder.id,
          direction: el.dataset.action === "folder-up" ? -1 : 1,
        });
        closeDialog();
        await refresh();
        break;
      case "confirm-delete-folder":
        dialog = "delete-folder";
        render();
        break;
      case "delete-folder-inbox":
      case "delete-folder-posts":
        await send("deleteFolder", {
          id: dialogData.folder.id,
          disposition:
            el.dataset.action === "delete-folder-inbox" ? "inbox" : "delete",
        });
        dialog = "";
        dialogData = null;
        await refresh();
        flash("フォルダを削除しました");
        break;
      case "post-menu":
        dialogData = {
          post: state.posts.find((p) => p.key === el.dataset.key),
        };
        dialog = "post-menu";
        render();
        break;
      case "delete-post": {
        const post = await send("deletePost", { key: dialogData.post.key });
        dialog = "";
        dialogData = null;
        await refresh();
        flash("ポストを削除しました", () => send("restorePost", { post }));
        break;
      }
      case "dismiss":
        closeDialog();
        break;
      case "more-posts":
        limit += 100;
        render();
        break;
      case "undo": {
        const fn = toastValue?.undo;
        toastValue = null;
        if (fn) {
          await fn();
          await refresh();
          flash("元に戻しました");
        }
        break;
      }
      case "export": {
        const backup = await send("exportBackup");
        const blob = new Blob([JSON.stringify(backup, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `bookmark-workspace-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        flash("バックアップを書き出しました");
        break;
      }
      case "import-backup":
        uiRoot.getElementById("backup-file").click();
        break;
      case "confirm-restore": {
        const result = await send("restoreBackup", {
          backup: dialogData.backup,
        });
        dialog = "";
        dialogData = null;
        selected = "all";
        await refresh();
        flash(
          `${result.posts.toLocaleString("ja-JP")}件のポストを復元しました`,
        );
        break;
      }
      case "reset-layout":
        await send("resetLayout");
        await refresh();
        flash("フォルダの配置をリセットしました");
        break;
      case "reset-settings":
        await send("saveSettings", { settings: DEFAULT_SETTINGS });
        await refresh();
        flash("設定を初期値に戻しました");
        break;
    }
  } catch (error) {
    flash(error.message);
  }
});
app.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    if (e.target.id === "folder-form") {
      const f = dialogData?.folder;
      const folder = readFolderFields(e.target);
      await send(
        f ? "updateFolder" : "createFolder",
        f ? { id: f.id, changes: folder } : { folder },
      );
      dialog = "";
      dialogData = null;
      await refresh();
      flash(f ? "フォルダを更新しました" : "フォルダを作成しました");
    }
    if (e.target.id === "move-form")
      await move(
        dialogData.post.key,
        uiRoot.getElementById("destination").value,
      );
  } catch (error) {
    flash(error.message);
  }
});
app.addEventListener("input", (e) => {
  if (e.target.id === "post-search") {
    query = e.target.value;
    limit = 100;
    render();
  } else if (e.target.id === "folder-search") {
    folderQuery = e.target.value;
    render();
  } else if (e.target.dataset.setting && e.target.type === "range") {
    const output = e.target.nextElementSibling;
    if (output)
      output.textContent = `${e.target.value}${output.textContent.replace(/[\d.]/g, "")}`;
  }
});
app.addEventListener("change", async (e) => {
  try {
    if (e.target.id === "sort") {
      sort = e.target.value;
      render();
    } else if (e.target.dataset.setting) {
      const value =
        e.target.type === "checkbox"
          ? e.target.checked
          : e.target.type === "range" || e.target.dataset.setting === "holdMs"
            ? Number(e.target.value)
            : e.target.value;
      state.settings = await send("saveSettings", {
        settings: { [e.target.dataset.setting]: value },
      });
      render();
    } else if (e.target.id === "backup-file") {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 100 * 1024 * 1024)
        throw new Error("ファイルが大きすぎます");
      let backup;
      try {
        backup = JSON.parse(await file.text());
      } catch {
        throw new Error("JSONファイルを読み取れませんでした");
      }
      dialog = "restore";
      dialogData = { backup };
      render();
    }
  } catch (error) {
    flash(error.message);
  }
});
app.addEventListener("dragstart", (e) => {
  const item = e.target.closest("[data-post]");
  if (!item) return;
  e.dataTransfer.setData("text/x-xbw-post", item.dataset.post);
  e.dataTransfer.effectAllowed = "move";
  item.classList.add("dragging");
});
app.addEventListener("dragend", (e) => {
  e.target.closest("[data-post]")?.classList.remove("dragging");
  app
    .querySelectorAll(".drag-over")
    .forEach((x) => x.classList.remove("drag-over"));
});
app.addEventListener("dragover", (e) => {
  const target = e.target.closest("[data-drop]");
  if (!target || target.dataset.drop === "all") return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  target.classList.add("drag-over");
});
app.addEventListener("dragleave", (e) =>
  e.target.closest("[data-drop]")?.classList.remove("drag-over"),
);
app.addEventListener("drop", async (e) => {
  const target = e.target.closest("[data-drop]");
  const key = e.dataTransfer.getData("text/x-xbw-post");
  if (!target || !key || target.dataset.drop === "all") return;
  e.preventDefault();
  target.classList.remove("drag-over");
  try {
    await move(key, target.dataset.drop);
  } catch (error) {
    flash(error.message);
  }
});
uiRoot.addEventListener("keydown", (e) => {
  if (!dialog) return;
  if (e.key === "Escape") {
    closeDialog();
    return;
  }
  if (e.key === "Tab") {
    const focusable = [
      ...uiRoot.querySelectorAll(
        ".dialog button:not([disabled]),.dialog a[href],.dialog input:not([disabled]),.dialog select:not([disabled])",
      ),
    ];
    if (!focusable.length) return;
    const i = focusable.indexOf(uiRoot.activeElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      focusable.at(-1).focus();
    } else if (!e.shiftKey && (i === -1 || i === focusable.length - 1)) {
      e.preventDefault();
      focusable[0].focus();
    }
  }
});
runtime.storage.onChanged.addListener((changes, area) => {
  if (
    area !== "local" ||
    !changes.xbwRevision ||
    pendingWrites ||
    ownRevisions.has(changes.xbwRevision.newValue)
  )
    return;
  if (dialog) {
    needsRefresh = true;
    return;
  }
  refresh().catch(console.error);
});
export async function openFolder(folderId, action) {
  selected = folderId || "all";
  query = "";
  folderQuery = "";
  limit = 100;
  dialog = "";
  dialogData = null;
  await refresh();
  const folder = state.folders.find((entry) => entry.id === folderId);
  if (folder && (action === "edit" || action === "delete")) {
    dialog = action === "edit" ? "folder-form" : "delete-folder";
    dialogData = { folder };
    render();
  }
}
if (uiRoot === document) {
  const params = new URLSearchParams(location.search);
  openFolder(params.get("folder"), params.get("action")).catch((e) => {
    app.textContent = `データを読み込めませんでした: ${e.message}`;
  });
}

setupMediaViewer(uiRoot, () => mediaEntries(filtered()));
