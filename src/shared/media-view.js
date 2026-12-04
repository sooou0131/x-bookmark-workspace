import { mediaForPost } from "./media-model.js";
import { createVideoPlayer } from "./video-player.js";
import playerCSS from "./player.css";
import { safePostUrl } from "./defaults.js";
import { icon, escapeHTML as esc } from "./icons.js";
import css from "./media.css";

export const POST_VIEWS = [
  ["icons", "アイコン表示", "grid"],
  ["list", "リスト表示", "list"],
  ["feed", "タイムライン表示", "feed"],
  ["media", "メディア表示", "media"],
];
export function mediaEntries(posts) {
  return posts.flatMap((post) => mediaForPost(post).map((media, index) => ({ post, media, index })));
}
function mediaTile({ post, media, index }) {
  const preview = media.type === "photo" ? media.previewUrl : media.poster;
  const label = `${post.author || post.handle || "ポスト"}の${media.type === "photo" ? "画像" : "動画"} ${index + 1}を開く`;
  return `<button type="button" class="xbw-media-tile" data-media-key="${esc(post.key || post.id)}" data-media-index="${index}" aria-label="${esc(label)}" title="${esc(label)}">
    ${preview ? `<img src="${esc(preview)}" alt="${esc(media.alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" draggable="false">` : `<span class="xbw-media-placeholder">${icon("video", 32)}</span>`}
    ${media.type !== "photo" ? `<span class="xbw-media-play" aria-hidden="true">${icon("play", 20)}${media.type === "gif" ? "GIF" : ""}</span>` : ""}
  </button>`;
}
export function mediaGallery(entries) {
  return entries.length ? `<div class="xbw-media-grid">${entries.map(mediaTile).join("")}</div>` :
    '<div class="xbw-media-empty"><h3>写真・動画はありません</h3><p>メディア付きのポストを保存すると、ここに表示されます。</p></div>';
}
export function postMedia(post) {
  const entries = mediaEntries([post]);
  return entries.length ? `<div class="xbw-post-media" data-count="${Math.min(4, entries.length)}">${entries.map(mediaTile).join("")}</div>` : "";
}

export function setupMediaViewer(root, getEntries) {
  const container = root instanceof Document ? root.body : root;
  const style = document.createElement("style");
  style.textContent = css + playerCSS;
  container.append(style);
  const dialog = document.createElement("dialog");
  dialog.className = "xbw-media-viewer";
  dialog.setAttribute("aria-label", "メディアビューア");
  container.append(dialog);
  let entries = [], position = 0, origin = null, player = null, token = 0;
  function release() {
    token++;
    player?.destroy();
    player = null;
  }
  const close = () => { if (dialog.open) dialog.close(); release(); };
  function render() {
    release();
    const activeToken = token;
    const { post, media } = entries[position];
    const isPhoto = media.type === "photo";
    const postUrl = safePostUrl(post.url);
    const control = (action, name, graphic, extra = "") => `<button type="button" class="xbw-viewer-button" data-media-action="${action}" aria-label="${name}" title="${name}" ${extra}>${icon(graphic, 22)}</button>`;
    dialog.innerHTML = `<div class="xbw-viewer-shell">
      <header class="xbw-viewer-header">${control("close", "閉じる", "close")}<div class="xbw-viewer-heading"><strong>${esc(post.author || post.handle || "保存したメディア")}</strong><span role="status">${(position + 1).toLocaleString("ja-JP")} / ${entries.length.toLocaleString("ja-JP")}</span></div>${isPhoto ? control("zoom", "原寸で表示", "zoom", 'aria-pressed="false"') : ""}</header>
      <div class="xbw-viewer-stage">
        ${control("previous", "前のメディア", "chevron", position === 0 ? "disabled" : "")}
        <div class="xbw-viewer-canvas">${isPhoto ? `<img class="xbw-viewer-image" src="${esc(media.url)}" alt="${esc(media.alt || `${post.author || "ポスト"}の画像`)}" referrerpolicy="no-referrer">` : ""}</div>
        ${control("next", "次のメディア", "chevron", position === entries.length - 1 ? "disabled" : "")}
      </div>
      <footer class="xbw-viewer-footer"><span class="xbw-media-quality" role="status">${isPhoto ? "原寸画像を読み込み中" : "動画を読み込み中"}</span>${postUrl ? `<a href="${esc(postUrl)}" target="_blank" rel="noopener noreferrer">元のポスト ${icon("external", 16)}</a>` : ""}</footer>
      <p class="xbw-media-error" role="status" hidden></p>
    </div>`;
    const quality = dialog.querySelector(".xbw-media-quality");
    const fail = (message) => {
      if (activeToken !== token) return;
      quality.textContent = "読み込めませんでした";
      const error = dialog.querySelector(".xbw-media-error");
      error.textContent = message;
      error.hidden = false;
    };
    if (isPhoto) {
      const image = dialog.querySelector(".xbw-viewer-image");
      let fallback = false;
      image.addEventListener("load", () => { quality.textContent = `${fallback ? "プレビュー" : "原寸画像"} · ${image.naturalWidth.toLocaleString("ja-JP")} × ${image.naturalHeight.toLocaleString("ja-JP")}`; });
      image.addEventListener("error", () => {
        if (!fallback && media.previewUrl && media.previewUrl !== media.url) {
          fallback = true; image.src = media.previewUrl;
        } else fail("画像を読み込めません。元のポストの公開状態や接続を確認してください。");
      });
    } else {
      player = createVideoPlayer(dialog.querySelector(".xbw-viewer-canvas"), media, {
        onStatus: (text) => { if (activeToken === token) quality.textContent = text; },
        onError: fail,
      });
    }
  }
  function move(delta) {
    if (position + delta < 0 || position + delta >= entries.length) return;
    const action = root.activeElement?.dataset?.mediaAction;
    position += delta; render();
    const target = dialog.querySelector(`[data-media-action="${action || "close"}"]`);
    (target && !target.disabled ? target : dialog.querySelector('[data-media-action="close"]')).focus();
  }
  root.addEventListener("click", (event) => {
    const tile = event.target.closest?.("[data-media-key]");
    if (!tile) return;
    entries = getEntries();
    position = entries.findIndex(({ post, index }) => (post.key || post.id) === tile.dataset.mediaKey && index === Number(tile.dataset.mediaIndex));
    if (position < 0) return;
    origin = tile;
    event.preventDefault();
    render(); dialog.showModal();
    dialog.querySelector('[data-media-action="close"]').focus();
  });
  dialog.addEventListener("click", (event) => {
    const action = event.target.closest?.("[data-media-action]")?.dataset.mediaAction;
    if (action === "close") close();
    if (action === "next") move(1);
    if (action === "previous") move(-1);
    if (action === "zoom") {
      const zoomed = dialog.querySelector(".xbw-viewer-canvas").classList.toggle("is-zoomed");
      const button = dialog.querySelector('[data-media-action="zoom"]');
      button.setAttribute("aria-pressed", String(zoomed));
      button.setAttribute("aria-label", zoomed ? "画面に合わせる" : "原寸で表示");
      button.title = button.getAttribute("aria-label");
    }
  });
  // Touch: swipe sideways for the next item, swipe down to close.
  let swipe = null;
  dialog.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1 || event.target.closest?.(".xbw-player-controls, .xbw-player-menu, .is-zoomed, header, footer")) { swipe = null; return; }
    swipe = { x: event.touches[0].clientX, y: event.touches[0].clientY, t: Date.now() };
  }, { passive: true });
  dialog.addEventListener("touchend", (event) => {
    if (!swipe) return;
    const dx = event.changedTouches[0].clientX - swipe.x, dy = event.changedTouches[0].clientY - swipe.y;
    const quick = Date.now() - swipe.t < 700;
    swipe = null;
    if (!quick) return;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) move(dx < 0 ? 1 : -1);
    else if (dy > 90 && dy > Math.abs(dx) * 1.4) close();
  }, { passive: true });
  dialog.addEventListener("keydown", (event) => {
    if (player?.handleKey(event)) { event.preventDefault(); event.stopPropagation(); return; }
    if (event.target.closest?.(".xbw-player-controls, .xbw-player-menu")) return;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      event.preventDefault(); event.stopPropagation(); move(["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : -1);
    }
  });
  dialog.addEventListener("close", () => { if (dialog.open) return; release(); dialog.replaceChildren(); entries = []; if (origin?.isConnected) origin.focus({ preventScroll: true }); });
  if (root.host) new MutationObserver(() => {
    if (root.host.style.display === "none" || root.host.dataset.enabled === "false") close();
  }).observe(root.host, { attributes: true, attributeFilter: ["style", "data-enabled"] });
  return { close, get visible() { return dialog.open; } };
}
