import { createThemeSync } from "../shared/theme.js";
import { runtime } from "../shared/runtime.js";
import css from "./overlay.css";
import themeCSS from "../../public/theme.css";
import { DEFAULT_SETTINGS } from "../shared/defaults.js";
import { icon, folderArt, escapeHTML as esc } from "../shared/icons.js";
import { folderScale, resizeDirections, setupFolderInteractions } from "./folder-interactions.js";
import { setupFolderDialog } from "./folder-dialog.js";
import { setupWorkspaceToggle } from "./workspace-toggle.js";
import { onMediaCaptured } from "./media-capture.js";
import { mediaForPost, mergeMedia } from "../shared/media-model.js";
import {
  findPost,
  isInteractive,
  isEditable,
  readPost,
  loadedPosts,
} from "./x-adapter.js";
const ownRevisions = new Set();
let pendingWrites = 0;
const send = async (type, payload = {}) => {
  const mutating = ![
    "snapshot",
    "exportBackup",
    "getMode",
    "setMode",
    "openManager",
    "getEnabled",
    "setEnabled",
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
const host = document.createElement("div");
host.id = "xbw-root";
document.documentElement.append(host);
const root = host.attachShadow({ mode: "open" });
const style = document.createElement("style");
style.textContent = themeCSS + css;
root.append(style);
const app = document.createElement("div");
root.append(app);
let data = { folders: [], posts: [], settings: { ...DEFAULT_SETTINGS } },
  active = false,
  hold = null,
  drag = null,
  selectedPost = null,
  suppressClick = false,
  toastTimer = 0,
  undo = null,
  renderToken = 0,
  layoutRenderDeferred = false,
  loadState = "loading",
  modeChanged = false,
  mutationInFlight = 0,
  countsByFolder = new Map(),
  blurAnimation = null,
  currentBlur = -1;
let workspaceEnabled = false, enabledSequence = 0, enabledPending = 0;
let enabledWrites = Promise.resolve();
const count = (id) => countsByFolder.get(id) || 0;
const theme = createThemeSync(host, () => data.settings, {
  onChange: (mode) => app.classList.toggle("dark", mode !== "light"),
});
function applyBackgroundBlur(value, immediate = false) {
  if (!document.body) return;
  const ms =
    data.settings.effects &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
      ? data.settings.animationMs
      : 0;
  const from = getComputedStyle(document.body).filter;
  blurAnimation?.cancel();
  blurAnimation = null;
  if (immediate && value === 0) { currentBlur = 0; return; }
  const base = getComputedStyle(document.body).filter;
  const target =
    value > 0 ? `${base === "none" ? "" : base + " "}blur(${value}px)` : base;
  const animation = document.body.animate(
    [{ filter: from }, { filter: target }],
    { duration: ms, easing: "ease", fill: "forwards" },
  );
  blurAnimation = animation;
  if (value === 0) animation.finished.catch(() => {}).finally(() => {
    animation.cancel();
    if (blurAnimation === animation) blurAnimation = null;
  });
  currentBlur = value;
}
function hexRGB(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");
}
function applySettings() {
  const s = data.settings;
  theme.update();
  host.style.setProperty(
    "--backdrop",
    `rgba(${hexRGB(s.backdropColor)},${s.backdropOpacity / 100})`,
  );
  host.style.setProperty("--blur", `${s.effects ? s.backdropBlur : 0}px`);
  host.style.setProperty("--motion", `${s.effects ? s.animationMs : 0}ms`);
  host.style.setProperty(
    "--hover-scale",
    1 + (s.effects ? s.motionIntensity : 0) * 0.00045,
  );
  host.style.setProperty(
    "--near-scale",
    1 + (s.effects ? s.motionIntensity : 0) * 0.0002,
  );
  host.style.setProperty("--panel-alpha", s.panelOpacity / 100);
  host.style.setProperty("--shadow", `${s.effects ? s.previewShadow : 0}px`);
  host.style.setProperty("--gap", `${s.gridGap}px`);
  host.style.setProperty("--folder-radius", `${s.folderRadius}px`);
  host.style.setProperty("--folder-opacity", s.folderOpacity / 100);
  host.style.setProperty("--user-font", `${s.fontSize}px`);
  host.style.setProperty("--font-delta", `${s.fontSize - 14}px`);
  const blur = active && s.effects ? s.backdropBlur : 0;
  if (active && currentBlur !== blur) applyBackgroundBlur(blur);
}
function freeRows() {
  return Math.max(1, Math.min(5, Math.floor((innerHeight - 300) / 160)));
}
const resizeMarkup = `<span class="folder-resize-area" aria-hidden="true">${resizeDirections.map((dir) => `<span class="folder-resize-hit" data-resize="${dir}"></span>`).join("")}</span>`;
function buildFolder(f, i, stage = false) {
  const n = count(f.id);
  const scale = folderScale(f.size, data);
  const rows = freeRows(),
    row = Math.floor(i / 2);
  const rightStart = Math.min(0.94, 300 / Math.max(1, innerHeight - 120));
  const start = i % 2 ? rightStart : 0.14;
  const pos = f.position || {
    x: i % 2 ? 0.97 : 0.03,
    y: rows === 1 ? start : start + ((0.94 - start) * row) / (rows - 1),
  };
  // Percent translation uses the rendered card's dimensions, including when
  // its icon, label or viewport changes size.
  const x = pos.x * 100, y = pos.y * 100;
  const position = stage ? `left:${x}%;top:${y}%;translate:${-x}% ${-y}%;` : "";
  const countLabel = `${n.toLocaleString("ja-JP")}件`;
  return `<button type="button" class="folder-item" data-folder="${esc(f.id)}" ${stage ? 'data-floating aria-describedby="folder-gesture-help folder-menu-help"' : 'aria-describedby="folder-menu-help"'} style="--folder-scale:${scale};${position}" aria-label="${esc(f.name)}を開く、${countLabel}"><span class="folder-visual">${folderArt(f.color, f.icon || data.settings.folderIcon)}${resizeMarkup}</span><span class="folder-copy"><span class="folder-name">${esc(f.name)}</span><span class="folder-meta">${countLabel}</span></span></button>`;
}
function renderFolderItems(container, stage, limit, emptyMessage = "") {
  container.innerHTML =
    data.folders
      .map((f, i) =>
        !stage || i < limit || f.position ? buildFolder(f, i, stage) : "",
      )
      .join("") || emptyMessage;
}
function mountPanel() {
  const choices = [
    ["grid", "グリッド表示"],
    ["list", "リスト表示"],
    ["free", "自由配置"],
  ]
    .map(
      ([name, label]) =>
        `<button type="button" data-view="${name}" aria-label="${label}" title="${label}">${icon(name, 16)}</button>`,
    )
    .join("");
  app.innerHTML = `
    <div class="backdrop"></div>
    <div class="free-stage" aria-label="自由配置のフォルダ" inert></div>
    <section class="shelf" aria-label="整理モードのフォルダ" inert>
      <header class="shelf-head">
        <div class="head-line">
          <div><div class="eyebrow">X Bookmark Workspace</div><div class="title">フォルダに保存</div></div>
          <button type="button" class="icon-button" data-action="manager" aria-label="管理・設定を開く" title="管理・設定を開く">${icon("settings", 19)}</button>
        </div>
        <p class="instruction" aria-live="polite"></p>
        <p class="layout-tip" id="folder-gesture-help" hidden>つかんで移動、端を引いてサイズ変更</p>
        <span id="folder-menu-help" hidden>右クリック、長押し、またはShiftとF10キーで操作メニューを開けます</span>
      </header>
      <div class="create-bar">
        <button type="button" class="create-folder" data-action="new" aria-expanded="false" aria-controls="form-slot">${icon("plus", 18)}<span>新規フォルダを作成</span></button>
        <button type="button" class="text-button" data-action="reload-folders" hidden>フォルダを再読み込み</button>
      </div>
      <div id="form-slot"></div>
      <div class="toolbar"><div class="segmented" aria-label="フォルダの表示方法">${choices}</div><span class="count"></span></div>
      <div class="folder-scroll"><div id="folder-items"></div></div>
      <footer class="shelf-foot">
        <span><span class="s-key">S</span> で整理を終了</span>
        <button type="button" class="text-button" data-action="import" hidden>表示中を読み込む</button>
      </footer>
    </section>
    <div id="folder-context-menu" class="folder-context-menu" role="menu" hidden>
      <div class="folder-menu-name" aria-hidden="true"></div>
      <button type="button" role="menuitem" tabindex="-1" data-folder-command="open">${icon("folderOpen", 16)}<span>開く</span></button>
      <button type="button" role="menuitem" tabindex="-1" data-folder-command="edit">${icon("edit", 16)}<span>名前・色・サイズを変更</span></button>
      <button type="button" role="menuitem" tabindex="-1" data-folder-command="save" hidden>${icon("bookmark", 16)}<span>選択中のポストを保存</span></button>
      <button type="button" role="menuitem" tabindex="-1" data-folder-command="reset-size" hidden>${icon("undo", 16)}<span>サイズを標準に戻す</span></button>
      <button type="button" role="menuitem" tabindex="-1" data-folder-command="reset-position" hidden>${icon("grid", 16)}<span>位置を自動配置に戻す</span></button>
      <div class="folder-menu-divider" role="separator"></div>
      <button type="button" role="menuitem" tabindex="-1" data-folder-command="delete">${icon("trash", 16)}<span>削除…</span></button>
    </div>
    <dialog id="folder-dialog" class="folder-dialog" aria-labelledby="folder-dialog-title"></dialog>
    <div class="toast" role="status" aria-live="polite"></div>`;
}
function render() {
  // Replacing a captured button would cancel the pointer gesture.
  if (folderControls.pointerActive) {
    layoutRenderDeferred = true;
    return;
  }
  layoutRenderDeferred = false;
  const focused = root.activeElement;
  const s = data.settings;
  const view = s.folderView;
  const free = view === "free";
  const compact = s.folderNames === "compact";
  const ready = loadState === "ready";
  const limit = freeRows() * 2;
  const stage = root.querySelector(".free-stage");
  const shelf = root.querySelector(".shelf");
  const list = root.getElementById("folder-items");
  const isBookmarks = /^\/i\/bookmarks/.test(location.pathname);
  const importButton = shelf.querySelector('[data-action="import"]');
  const instruction = shelf.querySelector(".instruction");
  const message =
    loadState === "loading"
      ? "フォルダを読み込んでいます"
      : loadState === "error"
        ? "フォルダを読み込めませんでした"
        : data.folders.length
          ? "ポストを持って、フォルダにドロップ"
          : "まず保存先のフォルダを作成してください";
  if (instruction.textContent !== message) instruction.textContent = message;
  root.getElementById("folder-gesture-help").hidden = !free || !data.folders.length;
  shelf.classList.toggle("free-shelf", free);
  shelf.classList.toggle("overflow", free && data.folders.length > limit);
  shelf.querySelector('[data-action="new"]').hidden =
    !ready || shelf.classList.contains("creating");
  shelf.querySelector('[data-action="reload-folders"]').hidden =
    loadState !== "error";
  importButton.hidden = !isBookmarks;
  importButton.disabled = !ready;
  for (const button of shelf.querySelectorAll("[data-view]")) {
    button.setAttribute("aria-pressed", String(button.dataset.view === view));
    button.disabled = !ready;
  }
  shelf.querySelector(".count").textContent = ready
    ? `${data.folders.length.toLocaleString("ja-JP")}フォルダ`
    : "";
  stage.hidden = !free;
  stage.classList.toggle("compact-names", compact);
  if (free) renderFolderItems(stage, true, limit);
  else stage.replaceChildren();
  list.className = view === "grid" ? "folder-grid" : "folder-list";
  list.classList.toggle(
    "dense",
    view === "grid" && s.autoSize && data.folders.length > 9,
  );
  list.classList.toggle("compact-names", compact);
  renderFolderItems(
    list,
    false,
    limit,
    ready ? '<p class="empty">フォルダを作成して<br>ポストの整理を始めましょう</p>' : "",
  );
  applySettings();
  folderControls.afterRender(focused);
  if (drag) positionDrag(drag.x, drag.y);
}
async function refresh() {
  const token = ++renderToken;
  if (loadState === "error") {
    loadState = "loading";
    render();
  }
  try {
    const next = await send("snapshot");
    if (token !== renderToken) return;
    data = next;
    loadState = "ready";
    countsByFolder = new Map();
    for (const post of data.posts)
      countsByFolder.set(
        post.folderId,
        (countsByFolder.get(post.folderId) || 0) + 1,
      );
    render();
  } catch (e) {
    console.error(e);
    if (token === renderToken && loadState !== "ready") {
      loadState = "error";
      render();
    }
  }
}
function toast(message, undoFn) {
  const node = root.querySelector(".toast");
  if (!node) return;
  node.replaceChildren(document.createTextNode(message));
  if (undoFn) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = "取り消す";
    b.onclick = async () => {
      try {
        await undoFn();
        await refresh();
        toast("元に戻しました");
      } catch (e) {
        toast(e.message);
      }
    };
    node.append(b);
  }
  node.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("show"), 4500);
}
function mode(value, persist = true, immediate = false) {
  if (value && !workspaceEnabled) return;
  if (persist) modeChanged = true;
  if (active === value) return;
  active = value;
  app.classList.toggle("active", value);
  root.querySelector(".shelf").inert = !value;
  root.querySelector(".free-stage").inert = !value;
  applyBackgroundBlur(
    value && data.settings.effects ? data.settings.backdropBlur : 0,
    immediate,
  );
  if (persist) send("setMode", { active: value }).catch(console.error);
  if (!value) {
    cancelHold();
    endDrag(false);
    folderControls.cancel();
    selectedPost = null;
  }
}
function applyEnabled(value, announce = false) {
  workspaceEnabled = value !== false;
  host.dataset.enabled = String(workspaceEnabled);
  workspaceSwitch.update(workspaceEnabled, announce);
  if (workspaceEnabled) return;
  cancelHold();
  endDrag(false);
  folderControls.cancel();
  mode(false, false, true);
  modeChanged = true;
  applyBackgroundBlur(0, true);
  suppressClick = false;
  selectedPost = null;
  root.getElementById("folder-dialog").close();
  root.querySelector(".toast").classList.remove("show");
  clearTimeout(toastTimer);
  const manager = document.getElementById("xbw-userscript-manager");
  if (manager) manager.style.display = "none";
  const viewer = document.getElementById("xbw-userscript-viewer");
  if (viewer) viewer.style.display = "none";
  void send("setMode", { active: false }).catch(console.error);
}
async function toggleWorkspace() {
  await enabledLoad;
  const previous = workspaceEnabled;
  const value = !previous;
  const sequence = ++enabledSequence;
  enabledPending++;
  applyEnabled(value, true);
  // Optimistic UI, ordered tiny writes; fast repeated toggles don't rewrite
  // the bookmark database or let an earlier response overwrite the last one.
  const write = enabledWrites.catch(() => {}).then(() => send("setEnabled", { enabled: value }));
  enabledWrites = write;
  try { await write; }
  catch {
    if (sequence === enabledSequence) { applyEnabled(previous); workspaceSwitch.error(); }
  } finally {
    enabledPending--;
  }
  if (!enabledPending && sequence === enabledSequence) {
    try {
      const stored = await send("getEnabled");
      if (!enabledPending && sequence === enabledSequence && stored !== workspaceEnabled) applyEnabled(stored);
    } catch { /* The immediate state remains usable if the follow-up read fails. */ }
  }
}
function cancelHold() {
  if (hold) {
    clearTimeout(hold.timer);
    hold = null;
  }
}
function clonePreview(article, post) {
  const wrapper = document.createElement("div");
  wrapper.className = "preview";
  const rect = article.getBoundingClientRect();
  try {
    const clone = article.cloneNode(true);
    const originals = [article, ...article.querySelectorAll("*")];
    const copies = [clone, ...clone.querySelectorAll("*")];
    for (let i = 0; i < Math.min(originals.length, 700); i++) {
      const src = originals[i],
        dst = copies[i];
      if (!(dst instanceof Element)) continue;
      const computed = getComputedStyle(src);
      let rules = "";
      for (const prop of computed) {
        rules += `${prop}:${computed.getPropertyValue(prop)};`;
      }
      dst.setAttribute("style", rules);
      dst.removeAttribute("id");
      dst.removeAttribute("tabindex");
      dst.removeAttribute("href");
      dst.removeAttribute("contenteditable");
    }
    let surface = article;
    let background = "transparent";
    while (
      surface &&
      (!background ||
        background === "transparent" ||
        background === "rgba(0, 0, 0, 0)")
    ) {
      background = getComputedStyle(surface).backgroundColor;
      surface = surface.parentElement;
    }
    clone.style.backgroundColor =
      background && background !== "rgba(0, 0, 0, 0)" ? background : "#ffffff";
    clone.style.borderRadius = "16px";
    clone.style.width = `${rect.width}px`;
    clone.style.height = "auto";
    clone.style.maxHeight = "none";
    clone.style.margin = "0";
    clone.style.transform = "none";
    clone.style.position = "relative";
    clone.setAttribute("aria-hidden", "true");
    wrapper.append(clone);
  } catch {
    const fallback = document.createElement("div");
    fallback.className = "preview-fallback";
    for (const [tag, label] of [
      ["strong", post.author],
      ["span", post.handle],
      ["p", post.text],
    ]) {
      const node = document.createElement(tag);
      node.textContent = label;
      fallback.append(node);
    }
    wrapper.append(fallback);
  }
  wrapper.style.width = `${rect.width}px`;
  wrapper.style.maxHeight = `${Math.min(rect.height, innerHeight * 0.78)}px`;
  app.append(wrapper);
  return { wrapper, rect };
}
function beginDrag(article, point, post) {
  if (!article?.isConnected || !post) return;
  const { wrapper, rect } = clonePreview(article, post);
  const scale = data.settings.previewScale / 100;
  if (
    data.settings.effects &&
    data.settings.animationMs > 0 &&
    data.settings.motionIntensity > 0 &&
    !matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    wrapper.animate(
      [
        {
          opacity: 1 - (0.25 * data.settings.motionIntensity) / 100,
          scale: 1 - (0.02 * data.settings.motionIntensity) / 100,
        },
        { opacity: 1, scale: 1 },
      ],
      {
        duration: Math.min(data.settings.animationMs, 260),
        easing: "cubic-bezier(.2,.7,.2,1)",
      },
    );
  }
  drag = {
    article,
    post,
    wrapper,
    offsetX: point.x - rect.left,
    offsetY: point.y - rect.top,
    scale,
    target: null,
    near: null,
    x: point.x,
    y: point.y,
    pointerId: point.pointerId,
  };
  app.classList.add("post-dragging");
  selectedPost = post;
  positionDrag(point.x, point.y);
  document.getSelection()?.removeAllRanges();
  suppressClick = true;
}
function positionDrag(x, y) {
  if (!drag) return;
  drag.x = x;
  drag.y = y;
  drag.wrapper.style.transform = `translate3d(${x - drag.offsetX}px,${y - drag.offsetY}px,0) scale(${drag.scale})`;
  const target = root.elementFromPoint(x, y)?.closest?.("[data-folder]");
  if (target !== drag.target) {
    drag.target?.classList.remove("drop-target");
    drag.target = target || null;
    target?.classList.add("drop-target");
  }
  let near = null;
  if (!target) {
    for (const [dx, dy] of [
      [-24, 0],
      [24, 0],
      [0, -24],
      [0, 24],
    ]) {
      near = root.elementFromPoint(x + dx, y + dy)?.closest?.("[data-folder]");
      if (near) break;
    }
  }
  if (near !== drag.near) {
    drag.near?.classList.remove("near-target");
    drag.near = near;
    near?.classList.add("near-target");
  }
  const scroll = root.querySelector(".folder-scroll");
  if (scroll) {
    const r = scroll.getBoundingClientRect();
    if (x >= r.left && x <= r.right) {
      if (y < r.top + 28) scroll.scrollTop -= 12;
      else if (y > r.bottom - 28) scroll.scrollTop += 12;
    }
  }
}
async function saveInto(folderId, preview, dropTarget) {
  const folder = data.folders.find((f) => f.id === folderId);
  if (!folder || !selectedPost) return;
  mutationInFlight++;
  try {
    const latest = loadedPosts().find((post) => post.id === selectedPost.id);
    if (latest) selectedPost = { ...selectedPost, media: mergeMedia(mediaForPost(selectedPost), latest.media) };
    const result = await send("savePost", { folderId, post: selectedPost });
    if (
      preview &&
      data.settings.effects &&
      data.settings.dropAnimation &&
      data.settings.motionIntensity > 0 &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      const target = (
        dropTarget ||
        root.querySelector(`[data-folder="${CSS.escape(folderId)}"]`)
      )?.getBoundingClientRect();
      if (target) {
        await preview
          .animate(
            [
              { opacity: 1, transform: preview.style.transform },
              {
                opacity: 1 - data.settings.motionIntensity / 100,
                transform: `translate3d(${target.left + target.width / 2}px,${target.top + target.height / 2}px,0) scale(${1 - (0.92 * data.settings.motionIntensity) / 100})`,
              },
            ],
            {
              duration: Math.max(100, data.settings.animationMs),
              easing: "cubic-bezier(.2,.7,.2,1)",
              fill: "forwards",
            },
          )
          .finished.catch(() => {});
        preview.remove();
      } else preview.remove();
    } else preview?.remove();
    undo = () =>
      send("undoSave", { saved: result.saved, previous: result.previous });
    await refresh();
    toast(`「${folder.name}」に保存しました`, undo);
  } catch (e) {
    preview?.remove();
    toast(e.message);
  } finally {
    mutationInFlight--;
  }
}
function endDrag(shouldSave = true) {
  if (!drag) return;
  const current = drag;
  drag = null;
  app.classList.remove("post-dragging");
  current.target?.classList.remove("drop-target");
  current.near?.classList.remove("near-target");
  if (shouldSave && current.target) {
    saveInto(current.target.dataset.folder, current.wrapper, current.target);
  } else current.wrapper.remove();
}
document.addEventListener(
  "pointerdown",
  (event) => {
    if (
      !workspaceEnabled ||
      event.button !== 0 ||
      event.pointerType !== "mouse" ||
      folderDialog.visible ||
      folderControls.pointerActive ||
      drag ||
      event.composedPath().includes(host)
    )
      return;
    const article = findPost(event.target);
    if (!article || isInteractive(event.target, article)) return;
    const post = readPost(article);
    if (!post) return;
    const point = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    if (active) {
      beginDrag(article, point, post);
      return;
    }
    cancelHold();
    const candidate = {
      article,
      post,
      point,
      pointerId: event.pointerId,
      timer: null,
    };
    candidate.timer = setTimeout(() => {
      if (hold !== candidate) return;
      hold = null;
      if (!article.isConnected || document.hidden) return;
      mode(true);
      beginDrag(article, point, post);
    }, data.settings.holdMs);
    hold = candidate;
  },
  true,
);
document.addEventListener(
  "pointermove",
  (event) => {
    if (!workspaceEnabled) return;
    if (
      hold &&
      hold.pointerId === event.pointerId &&
      Math.hypot(event.clientX - hold.point.x, event.clientY - hold.point.y) > 8
    )
      cancelHold();
    if (drag?.pointerId === event.pointerId) {
      if (event.buttons === 0) {
        endDrag(false);
        suppressClick = false;
        return;
      }
      event.preventDefault();
      positionDrag(event.clientX, event.clientY);
    }
  },
  true,
);
document.addEventListener(
  "pointerup",
  (event) => {
    if (!workspaceEnabled) return;
    if (hold?.pointerId === event.pointerId) cancelHold();
    if (drag?.pointerId === event.pointerId) {
      event.preventDefault();
      positionDrag(event.clientX, event.clientY);
      endDrag(true);
      setTimeout(() => {
        suppressClick = false;
      }, 0);
    }
  },
  true,
);
document.addEventListener(
  "pointercancel",
  (event) => {
    if (!workspaceEnabled) return;
    if (hold?.pointerId === event.pointerId) cancelHold();
    if (drag?.pointerId === event.pointerId) {
      endDrag(false);
      suppressClick = false;
    }
  },
  true,
);
document.addEventListener(
  "dragstart",
  (event) => {
    if (!workspaceEnabled) return;
    // Do not let native image or link dragging interrupt a post gesture.
    if (drag || hold?.article.contains(event.target)) event.preventDefault();
  },
  true,
);
document.addEventListener(
  "click",
  (event) => {
    if (!workspaceEnabled) return;
    if (suppressClick) {
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressClick = false;
    } else if (
      active && data.settings.exitOnBlankClick && !drag && !folderDialog.visible &&
      event.button === 0 && !event.composedPath().includes(host) &&
      !event.composedPath().some((node) => node instanceof Element && (node.id === "xbw-userscript-manager" || node.id === "xbw-userscript-viewer")) &&
      event.target instanceof Element && !findPost(event.target) &&
      !isInteractive(event.target, document.body)
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      mode(false);
    }
  },
  true,
);
document.addEventListener(
  "keydown",
  (event) => {
    // On macOS Option+1 can produce a non-"1" key value. Use the physical key.
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.isComposing && event.code === "Digit1") {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) void toggleWorkspace();
      return;
    }
    if (
      !workspaceEnabled ||
      !active ||
      folderDialog.visible ||
      event.isComposing ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      isEditable(event.target) ||
      event.composedPath().some(isEditable)
    )
      return;
    if (event.key.toLocaleLowerCase("en-US") === "s") {
      event.preventDefault();
      event.stopPropagation();
      mode(false);
    }
  },
  true,
);
let resizeFrame = 0;
window.addEventListener("resize", () => {
  folderControls.cancel();
  cancelAnimationFrame(resizeFrame);
  resizeFrame = requestAnimationFrame(() => {
    if (active && !drag && !isEditable(root.activeElement)) render();
  });
});
window.addEventListener("blur", () => {
  cancelHold();
  endDrag(false);
  folderControls.cancel();
  suppressClick = false;
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    cancelHold();
    endDrag(false);
    folderControls.cancel();
    suppressClick = false;
  }
});
function showNewFolderForm() {
  if (loadState !== "ready") return;
  const slot = root.getElementById("form-slot");
  if (!slot.firstElementChild) {
    slot.innerHTML = `
      <form class="new-form">
        <label for="new-folder">フォルダ名</label>
        <div class="new-form-row">
          <input id="new-folder" type="text" placeholder="フォルダ名" maxlength="100" required>
          <label class="color-label" for="new-folder-color">色</label>
          <input id="new-folder-color" type="color" aria-label="フォルダの色">
        </div>
        <div class="new-form-actions">
          <button type="button" class="form-cancel" data-action="cancel-new">キャンセル</button>
          <button type="submit" class="form-submit">作成</button>
        </div>
      </form>`;
    root.getElementById("new-folder-color").value = data.settings.accent;
    const create = root.querySelector('[data-action="new"]');
    create.hidden = true;
    create.setAttribute("aria-expanded", "true");
    root.querySelector(".shelf").classList.add("creating");
  }
  root.getElementById("new-folder").focus();
}
function closeNewFolderForm() {
  root.getElementById("form-slot").replaceChildren();
  const create = root.querySelector('[data-action="new"]');
  create.hidden = false;
  create.setAttribute("aria-expanded", "false");
  root.querySelector(".shelf").classList.remove("creating");
  if (active) create.focus();
}
export async function openFolderCreation() {
  await enabledLoad;
  if (!workspaceEnabled) return;
  mode(true);
  if (loadState === "loading") await initialLoad;
  if (active && loadState === "error") await refresh();
  if (active) showNewFolderForm();
}
root.addEventListener("click", async (event) => {
  if (!workspaceEnabled) return;
  const target = event.target.closest("button");
  if (!target) return;
  try {
    if (target.dataset.action === "manager") await send("openManager");
    else if (target.dataset.action === "new") showNewFolderForm();
    else if (target.dataset.action === "cancel-new") closeNewFolderForm();
    else if (target.dataset.action === "reload-folders") await refresh();
    else if (target.dataset.action === "import") {
      const count = await send("importVisible", { posts: loadedPosts() });
      await refresh();
      toast(`${count.toLocaleString("ja-JP")}件を未分類に読み込みました`);
    } else if (target.dataset.view) {
      await send("saveSettings", {
        settings: { folderView: target.dataset.view },
      });
      await refresh();
    }
  } catch (e) {
    toast(e.message);
  }
});
root.addEventListener("submit", async (event) => {
  if (!event.target.matches(".new-form")) return;
  event.preventDefault();
  if (!workspaceEnabled) return;
  const input = root.getElementById("new-folder");
  if (!input) return;
  const name = input.value.trim();
  if (!name) {
    input.value = "";
    input.reportValidity();
    return;
  }
  const form = event.target;
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled) return;
  const cancel = form.querySelector('[data-action="cancel-new"]');
  submit.disabled = true;
  cancel.disabled = true;
  form.setAttribute("aria-busy", "true");
  try {
    const folder = await send("createFolder", {
      folder: {
        name,
        color: root.getElementById("new-folder-color").value,
        icon: data.settings.folderIcon,
      },
    });
    // The write has succeeded. Show the destination immediately, even if
    // the follow-up snapshot is delayed or temporarily unavailable.
    closeNewFolderForm();
    if (!data.folders.some((entry) => entry.id === folder.id))
      data.folders = [...data.folders, folder];
    render();
    toast(`「${name}」を作成しました。ポストをドラッグして保存できます`);
    void refresh();
  } catch (e) {
    console.error("フォルダを作成できませんでした", e);
    toast("フォルダを作成できませんでした。もう一度お試しください");
  } finally {
    submit.disabled = false;
    cancel.disabled = false;
    form.removeAttribute("aria-busy");
  }
});
mountPanel();
const folderDialog = setupFolderDialog({ root, getData: () => data, count, send, refresh, toast });
const folderControls = setupFolderInteractions({
  root,
  getData: () => data,
  canInteract: () => workspaceEnabled && active && !drag && !folderDialog.visible,
  hasSelectedPost: () => Boolean(selectedPost),
  openFolder: folderDialog.open,
  saveSelectedPost: (id) => saveInto(id),
  async saveLayout(folder, changes, feedback) {
    const id = folder.id;
    const before = data.folders.find((entry) => entry.id === id) || folder;
    const previous = Object.fromEntries(Object.keys(changes).map((key) => [key, before[key]]));
    await send("updateFolder", { id, changes });
    await refresh();
    if (feedback) {
      const message = feedback === "size"
        ? `「${folder.name}」のサイズを${changes.size.toLocaleString("ja-JP")}%に変更しました`
        : `「${folder.name}」の配置を保存しました`;
      toast(message, () => send("updateFolder", { id, changes: previous }));
    }
  },
  onIdle(redraw) {
    if (redraw || layoutRenderDeferred) requestAnimationFrame(render);
  },
  onError: (error) => toast(error.message),
});
const workspaceSwitch = setupWorkspaceToggle(root, () => { void toggleWorkspace(); });

runtime.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.xbwEnabled && !enabledPending) {
    enabledSequence++;
    applyEnabled(changes.xbwEnabled.newValue !== false, true);
  }
  if (
    area === "local" &&
    changes.xbwRevision &&
    !drag &&
    !mutationInFlight &&
    !pendingWrites &&
    !ownRevisions.has(changes.xbwRevision.newValue)
  )
    refresh();
});
render();
const initialLoad = refresh();
const initialEnabledSequence = enabledSequence;
const enabledLoad = send("getEnabled").then((value) => {
  if (enabledSequence === initialEnabledSequence) applyEnabled(value);
}).catch((error) => {
  console.error(error);
  applyEnabled(false);
  workspaceSwitch.error();
});
Promise.all([send("getMode"), enabledLoad])
  .then(([restored]) => {
    if (restored && !modeChanged) mode(true, false);
  })
  .catch(console.error);

// Enrich older saves only from media the user has actually opened on X.
// This never changes folder membership, savedAt, text, or the stored order.
let enrichmentTimer = 0, enriching = false;
function scheduleMediaEnrichment() {
  clearTimeout(enrichmentTimer);
  enrichmentTimer = setTimeout(async () => {
    if (!workspaceEnabled || enriching || !data.posts.length) return;
    const stored = new Map(data.posts.map((post) => [post.id, post]));
    const posts = loadedPosts().filter((post) => {
      const previous = stored.get(post.id);
      return previous && post.media.length && JSON.stringify(mergeMedia(mediaForPost(previous), post.media)) !== JSON.stringify(previous.media);
    });
    if (!posts.length) return;
    enriching = true;
    try {
      await send("enrichMedia", { posts });
      await refresh();
      folderDialog.refreshPosts();
    } catch (error) { console.warn("メディア情報を更新できませんでした", error); }
    finally { enriching = false; }
  }, 800);
}
onMediaCaptured(scheduleMediaEnrichment);
if (document.body) new MutationObserver(scheduleMediaEnrichment).observe(document.body, {
  childList: true, subtree: true, attributes: true, attributeFilter: ["src", "poster"],
});
Promise.all([initialLoad, enabledLoad]).then(scheduleMediaEnrichment);
