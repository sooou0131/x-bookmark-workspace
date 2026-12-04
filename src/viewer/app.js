// Saved-post viewer with an X mobile-style layout. It runs in two places:
// on x.com inside the userscript (live data) and as a standalone site that
// reads an exported backup file. Both use the same data shape.
import { mediaForPost, safeMediaUrl } from "../shared/media-model.js";
import { INBOX, safePostUrl } from "../shared/defaults.js";
import { icon, escapeHTML as esc } from "../shared/icons.js";
import { mediaEntries, mediaGallery, setupMediaViewer } from "../shared/media-view.js";
import { getPlayerPrefs, setPlayerPrefs } from "../shared/video-player.js";
import { qrSvg } from "../shared/sync.js";
import css from "./viewer.css";

const PREFS_KEY = "xbw-viewer-prefs";
const PAGE = 40;
const SORTS = [["saved-new", "保存が新しい順"], ["saved-old", "保存が古い順"], ["posted-new", "投稿が新しい順"]];
const THEMES = [["auto", "自動"], ["light", "ライト"], ["dim", "ダークブルー"], ["dark", "ブラック"]];
const QUALITIES = [["max", "最高画質"], ["auto", "自動（回線に合わせる）"], [1080, "1080p"], [720, "720p"], [480, "480p"]];

function readPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      theme: THEMES.some(([id]) => id === v.theme) ? v.theme : "auto",
      sort: SORTS.some(([id]) => id === v.sort) ? v.sort : "saved-new",
    };
  } catch { return { theme: "auto", sort: "saved-new" }; }
}
function writePrefs(prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* Convenience only. */ }
}

const timeOf = (post) => Date.parse(post.postedAt) || 0;
function shortTime(post) {
  const t = timeOf(post);
  if (!t) return "";
  const diff = Date.now() - t;
  if (diff < 0) return new Date(t).toLocaleDateString("ja-JP", { month: "short", day: "numeric" });
  if (diff < 60e3) return "今";
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)}分`;
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)}時間`;
  const d = new Date(t);
  return d.getFullYear() === new Date().getFullYear()
    ? `${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
function longTime(value) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  const time = d.toLocaleTimeString("ja-JP", { hour: "numeric", minute: "2-digit", hour12: true });
  return `${time} · ${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
const savedDate = (ms) => {
  const d = new Date(ms);
  return Number.isFinite(d.getTime()) ? `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}` : "";
};

// Text is escaped before links are added; only X links are generated.
function richText(text) {
  const pattern = /(https?:\/\/[^\s<>"']+)|(^|[^\w@])@([A-Za-z0-9_]{1,15})|(^|[^\w#&])#([\p{L}\p{N}_]+)/gu;
  let out = "", last = 0;
  for (const m of String(text || "").matchAll(pattern)) {
    out += esc(text.slice(last, m.index));
    if (m[1]) {
      let url = m[1];
      try { url = new URL(url).href; } catch { url = ""; }
      out += url && /^https?:/.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(m[1].replace(/^https?:\/\//, "").slice(0, 40))}${m[1].replace(/^https?:\/\//, "").length > 40 ? "…" : ""}</a>` : esc(m[1]);
    } else if (m[3]) out += `${esc(m[2])}<a href="https://x.com/${esc(m[3])}" target="_blank" rel="noopener noreferrer">@${esc(m[3])}</a>`;
    else if (m[5]) out += `${esc(m[4])}<a href="https://x.com/hashtag/${encodeURIComponent(m[5])}" target="_blank" rel="noopener noreferrer">#${esc(m[5])}</a>`;
    last = m.index + m[0].length;
  }
  return out + esc(String(text || "").slice(last));
}

/**
 * @param {ShadowRoot|Document} root
 * @param {{ mode: "live"|"file", load(): Promise<any>, subscribe?(cb: () => void): void,
 *   exportBackup?(): Promise<any>, importFile?(file: File): Promise<void>, clear?(): Promise<void> }} source
 * @param {{ onClose?: () => void, themeHost?: Element, useHistory?: boolean, xTheme?: () => string }} options
 */
export function mountViewer(root, source, options = {}) {
  const container = root instanceof Document ? root.body : root;
  const themeHost = options.themeHost || (root instanceof Document ? root.documentElement : root.host);
  const style = document.createElement("style");
  style.textContent = css;
  const app = document.createElement("div");
  app.className = "v-app";
  container.append(style, app);
  const prefs = readPrefs();
  let data = { folders: [], posts: [] }, loaded = false, loadError = "";
  let tab = "home", filter = "all", query = "", detail = null, limit = PAGE, sheet = false, savedScroll = 0;
  let toastTimer = 0, listCache = null;
  const viewer = setupMediaViewer(root, () => mediaEntries(currentPosts()));

  // Theme -------------------------------------------------------------------
  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  function applyTheme() {
    let theme = prefs.theme;
    if (theme === "auto") theme = options.xTheme?.() || (systemDark.matches ? "dark" : "light");
    themeHost.dataset.theme = theme;
    const meta = root instanceof Document && root.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = { light: "#ffffff", dim: "#15202b", dark: "#000000" }[theme];
  }
  systemDark.addEventListener?.("change", applyTheme);

  // Data --------------------------------------------------------------------
  const folderMap = () => new Map(data.folders.map((f) => [f.id, f]));
  function folderName(id) {
    if (id === INBOX) return "未分類";
    return folderMap().get(id)?.name || "削除されたフォルダ";
  }
  function folderColor(id) { return folderMap().get(id)?.color || "#536471"; }
  // "All" lists a post once even when it is saved in several folders.
  function basePosts() {
    if (listCache?.filter === filter) return listCache.posts;
    let posts;
    if (filter === "all") {
      const byId = new Map();
      for (const p of data.posts) {
        const prev = byId.get(p.id);
        if (!prev) byId.set(p.id, { ...p, folders: [p.folderId] });
        else {
          prev.folders.push(p.folderId);
          if ((p.savedAt || 0) > (prev.savedAt || 0)) Object.assign(prev, { ...p, folders: prev.folders });
        }
      }
      posts = [...byId.values()].map((p) => ({ ...p, folders: [p.folderId, ...p.folders.filter((id) => id !== p.folderId)] }));
    } else posts = data.posts.filter((p) => p.folderId === filter).map((p) => ({ ...p, folders: [p.folderId] }));
    listCache = { filter, posts };
    return posts;
  }
  function currentPosts() {
    if (detail) return [detail];
    let posts = basePosts();
    if (tab === "search" && query.trim()) {
      const terms = query.toLocaleLowerCase("ja-JP").split(/\s+/).filter(Boolean);
      posts = posts.filter((p) => {
        const hay = `${p.text} ${p.author} ${p.handle} ${p.folders.map(folderName).join(" ")}`.toLocaleLowerCase("ja-JP");
        return terms.every((t) => hay.includes(t));
      });
    }
    if (tab === "media") posts = posts.filter((p) => mediaForPost(p).length);
    const sorted = [...posts];
    if (prefs.sort === "saved-old") sorted.sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
    else if (prefs.sort === "posted-new") sorted.sort((a, b) => timeOf(b) - timeOf(a) || (b.savedAt || 0) - (a.savedAt || 0));
    else sorted.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    return sorted;
  }
  async function reload() {
    try {
      const snapshot = await source.load();
      data = { folders: Array.isArray(snapshot?.folders) ? snapshot.folders : [], posts: Array.isArray(snapshot?.posts) ? snapshot.posts : [] };
      loadError = "";
      if (filter !== "all" && filter !== INBOX && !data.folders.some((f) => f.id === filter)) filter = "all";
      if (detail) detail = data.posts.find((p) => p.key === detail.key) ? { ...data.posts.find((p) => p.key === detail.key), folders: detail.folders } : null;
    } catch (error) {
      loadError = error?.message || "読み込みに失敗しました";
    }
    loaded = true;
    listCache = null;
    render();
  }
  source.subscribe?.(() => { if (!viewer.visible) reload(); });

  // Rendering ---------------------------------------------------------------
  const avatar = (post) => {
    const url = safeMediaUrl(post.avatar);
    const initial = esc((post.author || post.handle || "?").replace(/^@/, "").slice(0, 1).toUpperCase());
    return `<div class="v-avatar" aria-hidden="true">${url ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-initial="${initial}">` : initial}</div>`;
  };
  function mediaBlock(post) {
    const entries = mediaEntries([post]).slice(0, 4);
    if (!entries.length) return "";
    return `<div class="v-media" data-count="${entries.length}">${entries.map(({ media, index }) => {
      const preview = media.type === "photo" ? media.previewUrl : media.poster;
      const label = `${media.type === "photo" ? "画像" : media.type === "gif" ? "GIF" : "動画"} ${index + 1}を開く`;
      return `<button type="button" class="xbw-media-tile" data-media-key="${esc(post.key || post.id)}" data-media-index="${index}" aria-label="${label}">
        ${preview ? `<img src="${esc(preview)}" alt="${esc(media.alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" draggable="false">` : `<span class="xbw-media-placeholder">${icon("video", 32)}</span>`}
        ${media.type !== "photo" ? `<span class="xbw-media-play" aria-hidden="true">${icon("play", 24)}</span>` : ""}
        ${media.type === "gif" ? '<span class="v-badge">GIF</span>' : ""}
      </button>`;
    }).join("")}</div>`;
  }
  function postCell(post) {
    const url = safePostUrl(post.url);
    const time = shortTime(post);
    const folder = post.folders.length > 1 ? `${folderName(post.folders[0])} ほか${post.folders.length - 1}` : folderName(post.folders[0]);
    return `<article class="v-post" data-open="${esc(post.key)}" tabindex="0" aria-label="${esc(`${post.author || post.handle}のポスト`)}">
      ${avatar(post)}
      <div class="v-post-body">
        <div class="v-meta"><span class="v-name">${esc(post.author || post.handle || "不明")}</span><span class="v-handle">${esc(post.handle)}</span>${time ? `<span aria-hidden="true">·</span><time datetime="${esc(post.postedAt)}">${esc(time)}</time>` : ""}</div>
        ${post.text ? `<div class="v-text">${richText(post.text)}</div>` : ""}
        ${mediaBlock(post)}
        <div class="v-actions">
          <button type="button" class="v-action" data-filter="${esc(post.folders[0])}" title="フォルダを表示">${icon("folder", 18)}<span>${esc(folder)}</span></button>
          <span class="v-action" title="保存日">${icon("calendar", 18)}<span>${esc(savedDate(post.savedAt))}</span></span>
          <span class="v-action is-saved" title="保存済み">${icon("bookmarkFill", 18)}</span>
          <button type="button" class="v-action" data-copy="${esc(url)}" aria-label="リンクをコピー" title="リンクをコピー">${icon("link", 18)}</button>
          ${url ? `<a class="v-action" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Xで開く" title="Xで開く">${icon("external", 18)}</a>` : ""}
        </div>
      </div>
    </article>`;
  }
  function detailView(post) {
    const url = safePostUrl(post.url);
    const unique = [...new Set(post.folders)];
    const all = data.posts.filter((p) => p.id === post.id).map((p) => p.folderId);
    return `<div class="v-detail">
      <div class="v-author">${avatar(post)}<div><b>${esc(post.author || post.handle || "不明")}</b><span>${esc(post.handle)}</span></div></div>
      ${post.text ? `<div class="v-text">${richText(post.text)}</div>` : ""}
      ${mediaBlock(post)}
      ${timeOf(post) ? `<time datetime="${esc(post.postedAt)}">${esc(longTime(post.postedAt))}</time>` : '<time>投稿日時は未取得です</time>'}
      <div class="v-info">
        <div class="v-info-row">${icon("folder", 18)}<span>保存先</span>${[...new Set([...unique, ...all])].map((id) => `<button type="button" class="v-chip" data-filter="${esc(id)}"><span class="v-dot" style="background:${esc(folderColor(id))}"></span>${esc(folderName(id))}</button>`).join("")}</div>
        <div class="v-info-row">${icon("calendar", 18)}<span>保存日時 ${esc(longTime(post.savedAt))}</span></div>
      </div>
      <div class="v-detail-actions">
        ${url ? `<a class="v-pill is-primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon("external", 18)}Xで開く</a>` : ""}
        <button type="button" class="v-pill" data-copy="${esc(url)}" ${url ? "" : "disabled"}>${icon("link", 18)}リンクをコピー</button>
      </div>
    </div>`;
  }
  function tabsBar() {
    const tabs = [["all", "すべて"], [INBOX, "未分類"], ...data.folders.map((f) => [f.id, f.name, f.color])];
    return `<div class="v-tabs" role="tablist" aria-label="フォルダ">${tabs.map(([id, name, color]) =>
      `<button type="button" class="v-tab" role="tab" data-filter="${esc(id)}" aria-selected="${filter === id}">${color ? `<span class="v-dot" style="background:${esc(color)}"></span>` : ""}${esc(name)}</button>`).join("")}</div>`;
  }
  function header() {
    if (detail) return `<div class="v-bar"><button type="button" class="v-icon-button" data-act="back" aria-label="戻る">${icon("back", 20)}</button><h1>ポスト</h1></div>`;
    const close = options.onClose ? `<button type="button" class="v-icon-button v-close" data-act="close">Xに戻る</button>` : "";
    const gear = `<button type="button" class="v-icon-button" data-act="settings" aria-label="設定" title="設定">${icon("settings", 20)}</button>`;
    const count = basePosts().length;
    if (loaded && !data.posts.length && !data.folders.length) return `<div class="v-bar"><span class="v-logo">${icon("bookmark", 18)}</span><h1>ブックマーク</h1>${gear}${close}</div>`;
    if (tab === "search") return `<div class="v-bar"><span class="v-logo">${icon("bookmark", 18)}</span><h1>検索</h1>${gear}${close}</div>
      <div class="v-search"><label>${icon("search", 18)}<span class="v-visually-hidden">保存したポストを検索</span><input type="search" data-input="query" placeholder="保存したポストを検索" value="${esc(query)}" enterkeyhint="search" autocomplete="off"></label></div>`;
    if (tab === "folders") return `<div class="v-bar"><span class="v-logo">${icon("folder", 18)}</span><h1>フォルダ<small>${data.folders.length.toLocaleString("ja-JP")}個</small></h1>${gear}${close}</div>`;
    return `<div class="v-bar"><span class="v-logo">${icon(tab === "media" ? "media" : "bookmark", 18)}</span><h1>${tab === "media" ? "メディア" : "ブックマーク"}<small>${filter === "all" ? "すべて" : esc(folderName(filter))} · ${count.toLocaleString("ja-JP")}件</small></h1>${gear}${close}</div>${tabsBar()}`;
  }
  function welcome() {
    if (source.mode === "live") return `<div class="v-empty"><h2>まだ保存されていません</h2><p>Xのポストを長押ししてフォルダへ入れると、ここに表示されます。</p></div>`;
    return `<div class="v-empty" data-dropzone><h2>保存したポストを見る</h2>
      <p>X Bookmark Workspaceのバックアップ（JSON）を読み込むと、スマホ版Xのような画面で閲覧できます。データはこのブラウザの中だけに保存されます。</p>
      <ol class="v-steps"><li>XでViolentmonkeyのメニューから「保存したポストを見る」を開く</li><li>右上の設定から「バックアップを書き出す」</li><li>書き出したファイルをここで読み込む</li></ol>
      <button type="button" class="v-pill is-primary" data-act="import">${icon("upload", 20)}バックアップを読み込む</button></div>`;
  }
  function body() {
    if (!loaded) return '<div class="v-more">読み込み中</div>';
    if (loadError) return `<div class="v-empty"><h2>読み込めませんでした</h2><p>${esc(loadError)}</p><button type="button" class="v-pill" data-act="reload">再読み込み</button></div>`;
    if (!data.posts.length && !data.folders.length) return welcome();
    if (detail) return detailView(detail);
    if (tab === "folders") {
      const counts = new Map();
      for (const p of data.posts) counts.set(p.folderId, (counts.get(p.folderId) || 0) + 1);
      const row = (id, name, color, count) => `<button type="button" class="v-folder" data-filter="${esc(id)}"><span class="v-folder-mark" style="background:${esc(color)}">${icon(id === INBOX ? "inbox" : "folder", 22)}</span><span class="v-folder-name">${esc(name)}</span><span class="v-folder-count">${count.toLocaleString("ja-JP")}</span>${icon("chevron", 18)}</button>`;
      return row("all", "すべてのポスト", "#1d9bf0", new Set(data.posts.map((p) => p.id)).size) + row(INBOX, "未分類", "#536471", counts.get(INBOX) || 0) +
        data.folders.map((f) => row(f.id, f.name, f.color || "#368dd6", counts.get(f.id) || 0)).join("");
    }
    const posts = currentPosts();
    if (tab === "search" && !query.trim()) return `<div class="v-empty"><h2>保存したポストを検索</h2><p>本文、投稿者名、@ユーザー名、フォルダ名で探せます。スペースで区切ると絞り込めます。</p></div>`;
    if (!posts.length) return tab === "search"
      ? `<div class="v-empty"><h2>「${esc(query)}」の検索結果はありません</h2><p>別のキーワードを試すか、フォルダの選択を「すべて」にしてください。</p></div>`
      : `<div class="v-empty"><h2>${tab === "media" ? "写真・動画はありません" : "ポストはありません"}</h2><p>${tab === "media" ? "メディア付きのポストを保存すると、ここに並びます。" : "このフォルダに保存したポストが、ここに表示されます。"}</p></div>`;
    if (tab === "media") {
      const entries = mediaEntries(posts);
      return mediaGallery(entries.slice(0, limit * 3)) + (entries.length > limit * 3 ? '<div class="v-more" data-more>さらに読み込み中</div>' : "");
    }
    return posts.slice(0, limit).map(postCell).join("") + (posts.length > limit ? '<div class="v-more" data-more>さらに読み込み中</div>' : "");
  }
  function nav() {
    const item = (id, graphic, label) => `<button type="button" data-tab="${id}" aria-label="${label}" title="${label}" ${tab === id && !detail ? 'aria-current="page"' : ""}>${icon(graphic, 26)}</button>`;
    return `<nav class="v-nav" aria-label="メイン"><div class="v-nav-inner">${item("home", "home", "ホーム")}${item("search", "search", "検索")}${item("media", "media", "メディア")}${item("folders", "folder", "フォルダ")}</div></nav>`;
  }
  function settingsSheet() {
    const player = getPlayerPrefs();
    const radio = (group, id, label, checked) => `<button type="button" class="v-option" role="radio" aria-checked="${checked}" data-${group}="${id}"><span>${label}</span><span class="v-radio">${checked ? icon("check", 14) : ""}</span></button>`;
    const posts = new Set(data.posts.map((p) => p.id)).size;
    return `<div class="v-sheet" data-sheet ${sheet ? "" : "hidden"}><div class="v-sheet-panel" role="dialog" aria-modal="true" aria-label="設定">
      <div class="v-sheet-grip"></div><h2>設定</h2>
      ${syncSection()}
      <h3>テーマ</h3><div role="radiogroup" aria-label="テーマ">${THEMES.map(([id, label]) => radio("set-theme", id, label, prefs.theme === id)).join("")}</div>
      <h3>並び順</h3><div role="radiogroup" aria-label="並び順">${SORTS.map(([id, label]) => radio("set-sort", id, label, prefs.sort === id)).join("")}</div>
      <h3>動画</h3><div role="radiogroup" aria-label="既定の画質">${QUALITIES.map(([id, label]) => radio("set-quality", id, label, player.quality === id)).join("")}</div>
      <button type="button" class="v-option" role="switch" aria-checked="${player.muted}" data-act="mute-default"><span>ミュートで再生を始める</span><span class="v-radio">${player.muted ? icon("check", 14) : ""}</span></button>
      <p class="v-note">再生中の動画は、プレーヤー右下の設定ボタンから画質・再生速度・ループを切り替えられます。</p>
      <h3>データ</h3>
      <p class="v-note">ポスト ${posts.toLocaleString("ja-JP")}件 · フォルダ ${data.folders.length.toLocaleString("ja-JP")}個${source.mode === "file" && source.importedAt?.() ? ` · 読み込み ${esc(longTime(source.importedAt()))}` : ""}</p>
      ${source.exportBackup ? `<button type="button" class="v-option" data-act="export"><span>バックアップを書き出す</span>${icon("download", 20)}</button><p class="v-note">書き出したファイルをスマホなどに移し、ビューアのサイトで読み込むと同じ内容を閲覧できます。</p>` : ""}
      ${source.importFile ? `<button type="button" class="v-option" data-act="import"><span>バックアップを読み込む</span>${icon("upload", 20)}</button><p class="v-note">読み込むと、このブラウザに保存していた閲覧用データを置き換えます。</p>` : ""}
      ${source.clear && data.posts.length ? `<button type="button" class="v-option is-danger" data-act="clear"><span>このブラウザの閲覧用データを削除</span>${icon("trash", 20)}</button>` : ""}
      <button type="button" class="v-pill v-sheet-close" data-act="close-sheet">閉じる</button>
    </div></div>`;
  }
  function syncSection() {
    const sync = source.sync;
    if (!sync) return "";
    const st = sync.status();
    const when = (ms) => (ms ? esc(longTime(ms)) : "まだありません");
    if (source.mode === "live") {
      if (!st.enabled) return `<h3>スマホと同期</h3>
        <p class="v-note">保存データを暗号化してクラウドに置き、スマホのビューアへ自動で反映します。暗号を解く鍵はこの端末とスマホにしかなく、サーバー側では中身を読めません。</p>
        <button type="button" class="v-option" data-act="sync-enable" ${st.busy ? "disabled" : ""}><span>${st.busy ? "準備中…" : "同期を始める"}</span>${icon("upload", 20)}</button>${st.error ? `<p class="v-note v-error">${esc(st.error)}</p>` : ""}`;
      return `<h3>スマホと同期</h3>
        <div class="v-qr">${qrSvg(st.link)}</div>
        <p class="v-note">スマホのカメラでこのQRコードを読み取ると、同期済みのビューアが開きます。以後、ここで保存・整理した内容は自動でスマホに反映されます。QRコードとリンクは鍵を兼ねているので、他の人に見せないでください。</p>
        <p class="v-note">最終アップロード: ${st.busy ? "同期中…" : when(st.lastUpload)}</p>${st.error ? `<p class="v-note v-error">${esc(st.error)}</p>` : ""}
        <button type="button" class="v-option" data-copy="${esc(st.link)}"><span>同期リンクをコピー</span>${icon("link", 20)}</button>
        <button type="button" class="v-option" data-act="sync-now" ${st.busy ? "disabled" : ""}><span>今すぐ同期</span>${icon("upload", 20)}</button>
        <button type="button" class="v-option is-danger" data-act="sync-disable"><span>同期を止める（クラウドのデータも削除）</span>${icon("close", 20)}</button>`;
    }
    if (!st.enabled) return `<h3>パソコンと同期</h3><p class="v-note">X上のビューアの設定にある「スマホと同期」のQRコードを、このスマホのカメラで読み取ると自動で同期します。</p>`;
    return `<h3>パソコンと同期</h3>
      <p class="v-note">同期中 · 最終確認 ${st.busy ? "確認中…" : when(st.lastFetch)}${st.remoteAt ? ` · データ更新 ${when(st.remoteAt)}` : ""}</p>${st.error ? `<p class="v-note v-error">${esc(st.error)}</p>` : ""}
      <button type="button" class="v-option" data-act="sync-now" ${st.busy ? "disabled" : ""}><span>今すぐ更新</span>${icon("download", 20)}</button>
      <button type="button" class="v-option is-danger" data-act="sync-disable"><span>この端末の同期を解除</span>${icon("close", 20)}</button>`;
  }
  source.sync?.onChange?.(() => { if (sheet) render(); });
  let moreObserver = null;
  function render(keepFocus) {
    const focused = keepFocus ? root.activeElement?.dataset?.input : null;
    const caret = focused ? root.activeElement.selectionStart : 0;
    applyTheme();
    app.innerHTML = `<div class="v-column"><header class="v-header">${header()}</header><main class="v-main">${body()}</main></div>${nav()}${settingsSheet()}<div class="v-toast" role="status" aria-live="polite"></div><input type="file" accept="application/json,.json" data-input="file" hidden>`;
    if (focused) {
      const input = app.querySelector(`[data-input="${focused}"]`);
      input?.focus(); input?.setSelectionRange(caret, caret);
    }
    moreObserver?.disconnect();
    const more = app.querySelector("[data-more]");
    if (more && "IntersectionObserver" in window) {
      moreObserver = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) { limit += PAGE; renderMain(); }
      }, { root: app, rootMargin: "800px" });
      moreObserver.observe(more);
    } else if (more) more.textContent = "下へスクロールすると続きを表示します";
  }
  function renderMain() {
    const main = app.querySelector(".v-main");
    main.innerHTML = body();
    moreObserver?.disconnect();
    const more = main.querySelector("[data-more]");
    if (more) moreObserver?.observe(more);
  }
  function toast(text) {
    const el = app.querySelector(".v-toast");
    el.textContent = text;
    el.classList.add("is-shown");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-shown"), 2200);
  }

  // Navigation --------------------------------------------------------------
  function go(next, { push = true } = {}) {
    const wasDetail = Boolean(detail);
    if (next.tab !== undefined) tab = next.tab;
    if (next.filter !== undefined) { filter = next.filter; listCache = null; }
    if (next.detail !== undefined) {
      if (next.detail && !detail) savedScroll = app.scrollTop;
      detail = next.detail;
    }
    if (!next.keepLimit) limit = PAGE;
    render();
    if (detail) app.scrollTop = 0;
    else if (wasDetail) app.scrollTop = savedScroll;
    else if (!next.keepScroll) app.scrollTop = 0;
    if (options.useHistory && push && next.detail) history.pushState({ xbwViewer: "detail", key: detail.key }, "");
  }
  if (options.useHistory) addEventListener("popstate", () => { if (detail) go({ detail: null }, { push: false }); });
  const back = () => (options.useHistory && history.state?.xbwViewer === "detail" ? history.back() : go({ detail: null }));
  async function copy(url) {
    if (!url) return;
    try { await navigator.clipboard.writeText(url); toast("リンクをコピーしました"); }
    catch { toast("コピーできませんでした"); }
  }
  async function doExport() {
    try {
      const backup = await source.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      const d = new Date();
      a.download = `x-bookmarks-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`;
      a.href = URL.createObjectURL(blob);
      app.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast("バックアップを書き出しました");
    } catch (error) { toast(error?.message || "書き出せませんでした"); }
  }
  async function doImport(file) {
    if (!file) return;
    if (data.posts.length && !confirm("現在の閲覧用データを、このファイルの内容で置き換えますか？")) return;
    try {
      await source.importFile(file);
      sheet = false; detail = null; filter = "all"; tab = "home";
      await reload();
      toast("バックアップを読み込みました");
    } catch (error) { toast(error?.message || "読み込めませんでした"); }
  }

  app.addEventListener("click", (event) => {
    const t = event.target;
    if (t.closest("[data-media-key]")) return; // The media viewer handles it.
    const act = t.closest("[data-act]")?.dataset.act;
    const copyButton = t.closest("[data-copy]");
    const filterButton = t.closest("[data-filter]");
    const tabButton = t.closest("[data-tab]");
    if (t.closest("[data-sheet]") && t.matches("[data-sheet]")) { sheet = false; render(); return; }
    if (t.closest("a[href]")) return;
    if (copyButton) { copy(copyButton.dataset.copy); return; }
    if (t.closest("[data-set-theme]")) { prefs.theme = t.closest("[data-set-theme]").dataset.setTheme; writePrefs(prefs); render(); return; }
    if (t.closest("[data-set-sort]")) { prefs.sort = t.closest("[data-set-sort]").dataset.setSort; writePrefs(prefs); listCache = null; render(); return; }
    if (t.closest("[data-set-quality]")) { const q = t.closest("[data-set-quality]").dataset.setQuality; setPlayerPrefs({ quality: /^\d+$/.test(q) ? Number(q) : q }); render(); return; }
    if (act === "mute-default") { setPlayerPrefs({ muted: !getPlayerPrefs().muted }); render(); return; }
    if (act === "settings") { sheet = true; render(); app.querySelector(".v-sheet-panel button")?.focus(); return; }
    if (act === "close-sheet") { sheet = false; render(); return; }
    if (act === "sync-enable" || act === "sync-now") {
      const run = act === "sync-enable" ? source.sync.enable() : source.sync.now();
      render();
      run.then(() => { render(); const st = source.sync.status(); toast(st.error || (source.mode === "live" ? "同期しました" : "最新の内容を確認しました")); });
      return;
    }
    if (act === "sync-disable") {
      if (confirm(source.mode === "live" ? "同期を止め、クラウド上の暗号化データを削除しますか？スマホにはこれまでの内容が残ります。" : "この端末の同期を解除しますか？読み込み済みの内容は残ります。"))
        source.sync.disable().then(() => { render(); toast("同期を解除しました"); });
      return;
    }
    if (act === "close") { options.onClose?.(); return; }
    if (act === "back") { back(); return; }
    if (act === "reload") { reload(); return; }
    if (act === "export") { doExport(); return; }
    if (act === "import") { app.querySelector('[data-input="file"]').click(); return; }
    if (act === "clear") {
      if (confirm("このブラウザに保存した閲覧用データを削除しますか？（Xの拡張機能側のデータは消えません）"))
        source.clear().then(() => { sheet = false; return reload(); }).then(() => toast("削除しました"));
      return;
    }
    if (tabButton) { go({ tab: tabButton.dataset.tab, detail: null }); if (tab === "search") app.querySelector('[data-input="query"]')?.focus(); return; }
    if (filterButton) {
      const target = filterButton.dataset.filter;
      if (detail && options.useHistory && history.state?.xbwViewer === "detail") history.replaceState(null, "");
      go({ filter: target, tab: tab === "media" ? "media" : tab === "search" ? "search" : "home", detail: null, keepScroll: false });
      app.querySelector(`.v-tab[data-filter="${CSS.escape(target)}"]`)?.scrollIntoView({ inline: "center", block: "nearest" });
      return;
    }
    const open = t.closest("[data-open]");
    if (open && !getSelection()?.toString()) {
      const post = currentPosts().find((p) => p.key === open.dataset.open);
      if (post) go({ detail: post });
    }
  });
  app.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.matches("[data-open]")) { event.preventDefault(); event.target.click(); }
    if (event.key === "Escape" && !viewer.visible) {
      if (sheet) { sheet = false; render(); }
      else if (detail) back();
    }
  });
  app.addEventListener("input", (event) => {
    if (event.target.dataset.input === "query") { query = event.target.value; limit = PAGE; renderMain(); }
  });
  app.addEventListener("change", (event) => {
    if (event.target.dataset.input === "file") { doImport(event.target.files?.[0]); event.target.value = ""; }
  });
  // Broken avatars fall back to an initial instead of a broken-image box.
  app.addEventListener("error", (event) => {
    const img = event.target;
    if (img instanceof HTMLImageElement && img.parentElement?.classList.contains("v-avatar")) img.parentElement.textContent = img.dataset.initial || "";
  }, true);
  if (source.importFile) {
    app.addEventListener("dragover", (event) => { if (event.dataTransfer?.types?.includes("Files")) { event.preventDefault(); app.classList.add("v-drop"); } });
    app.addEventListener("dragleave", (event) => { if (event.target === app) app.classList.remove("v-drop"); });
    app.addEventListener("drop", (event) => { event.preventDefault(); app.classList.remove("v-drop"); doImport(event.dataTransfer?.files?.[0]); });
  }

  render();
  reload();
  return { reload, applyTheme, get visible() { return viewer.visible; }, closeMedia: () => viewer.close() };
}
