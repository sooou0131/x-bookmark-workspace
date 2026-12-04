// Custom video controls shared by the X overlay, the manager and the viewer.
// Native <video controls> are not used: they cannot offer a quality menu, and
// X's separate HLS audio rendition needs the full hls.js build to be audible.
import Hls from "hls.js/dist/hls.mjs";
import { playbackPlan, SYNTHETIC_MASTER } from "./media-model.js";
import { icon, escapeHTML as esc } from "./icons.js";

const PREFS_KEY = "xbw-player-prefs";
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const DEFAULT_PREFS = { volume: 1, muted: false, quality: "max", rate: 1 };
function readPrefs() {
  try {
    const value = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    return {
      volume: Number.isFinite(value.volume) ? Math.min(1, Math.max(0, value.volume)) : 1,
      muted: value.muted === true,
      quality: value.quality === "auto" || value.quality === "max" || Number.isFinite(value.quality) ? value.quality : "max",
      rate: RATES.includes(value.rate) ? value.rate : 1,
    };
  } catch { return { ...DEFAULT_PREFS }; }
}
function writePrefs(prefs) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* Preferences are a convenience. */ }
}
const formatTime = (seconds) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};
// Portrait clips are named after their short side, as video sites do.
const qualityName = (width, height) => {
  const side = width && height ? Math.min(width, height) : height || width;
  return side ? `${side}p` : "標準";
};

/** Build a playlist loader that serves the locally recombined master playlist. */
function loaderFor(manifest) {
  const Base = Hls.DefaultConfig.loader;
  return class SyntheticLoader extends Base {
    load(context, config, callbacks) {
      if (context.url !== SYNTHETIC_MASTER) return super.load(context, config, callbacks);
      this.context = context;
      const now = performance.now();
      Object.assign(this.stats.loading, { start: now, first: now, end: now });
      this.stats.loaded = this.stats.total = manifest.length;
      setTimeout(() => {
        if (!this.stats.aborted) callbacks.onSuccess({ url: context.url, data: manifest, code: 200 }, this.stats, context, null);
      }, 0);
    }
  };
}

/**
 * Mount a player for one saved video or GIF.
 * @returns {{ destroy(): void, handleKey(e: KeyboardEvent): boolean, video: HTMLVideoElement }}
 */
export function createVideoPlayer(container, media, { autoplay = true, onStatus = () => {}, onError = () => {} } = {}) {
  const isGif = media.type === "gif";
  const prefs = readPrefs();
  const plan = playbackPlan(media.sources);
  const root = document.createElement("div");
  root.className = "xbw-player";
  root.dataset.state = "paused";
  if (isGif) root.dataset.gif = "true";
  const button = (action, label, graphic, extra = "") =>
    `<button type="button" class="xbw-player-button" data-player="${action}" aria-label="${label}" title="${label}" ${extra}>${icon(graphic, 20)}</button>`;
  root.innerHTML = `<video class="xbw-player-video xbw-viewer-video" playsinline preload="auto" ${media.poster ? `poster="${esc(media.poster)}"` : ""} aria-label="${isGif ? "GIF" : "保存した動画"}"></video>
    <button type="button" class="xbw-player-big" data-player="toggle" aria-label="再生">${icon("play", 30)}</button>
    <div class="xbw-player-spinner" aria-hidden="true"></div>
    ${isGif ? '<span class="xbw-player-gif">GIF</span>' : ""}
    <div class="xbw-player-controls">
      <div class="xbw-player-seek"><div class="xbw-player-buffer"></div><input type="range" class="xbw-player-range" data-player="seek" min="0" max="1000" step="1" value="0" aria-label="再生位置"></div>
      <div class="xbw-player-row">
        ${button("toggle", "再生", "play")}
        <span class="xbw-player-time" aria-live="off"><span data-time="current">0:00</span> / <span data-time="duration">0:00</span></span>
        <span class="xbw-player-spacer"></span>
        ${isGif ? "" : `<div class="xbw-player-volume">${button("mute", "ミュート", "volume")}<input type="range" class="xbw-player-range xbw-player-level" data-player="volume" min="0" max="100" step="1" aria-label="音量"></div>`}
        ${button("menu", "設定", "settings", 'aria-haspopup="menu" aria-expanded="false"')}
        ${document.pictureInPictureEnabled && !isGif ? button("pip", "ピクチャーインピクチャー", "pip") : ""}
        ${button("fullscreen", "全画面", "expand")}
      </div>
    </div>
    <div class="xbw-player-menu" role="menu" hidden></div>
    <button type="button" class="xbw-player-unmute" data-player="unmute" hidden>${icon("volumeOff", 18)}<span>タップでミュート解除</span></button>`;
  container.append(root);
  const video = root.querySelector("video");
  const seek = root.querySelector('[data-player="seek"]');
  const volume = root.querySelector('[data-player="volume"]');
  const menu = root.querySelector(".xbw-player-menu");
  let hls = null, levels = [], mp4Index = 0, menuView = "", hideTimer = 0, destroyed = false, scrubbing = false, autoMuted = false;

  video.volume = prefs.volume;
  video.muted = isGif || prefs.muted;
  video.loop = isGif;
  video.playbackRate = isGif ? 1 : prefs.rate;
  if (volume) volume.value = String(Math.round(prefs.volume * 100));

  const setIcon = (action, graphic, label) => {
    for (const el of root.querySelectorAll(`.xbw-player-row [data-player="${action}"]`)) {
      el.innerHTML = icon(graphic, 20);
      el.setAttribute("aria-label", label);
      el.title = label;
    }
  };
  const fill = (input, ratio) => input?.style.setProperty("--p", `${Math.max(0, Math.min(1, ratio)) * 100}%`);
  function syncVolume() {
    if (!volume) return;
    const silent = video.muted || video.volume === 0;
    setIcon("mute", silent ? "volumeOff" : "volume", silent ? "ミュート解除" : "ミュート");
    volume.value = String(Math.round((video.muted ? 0 : video.volume) * 100));
    fill(volume, video.muted ? 0 : video.volume);
    root.querySelector('[data-player="unmute"]').hidden = !(autoMuted && video.muted);
  }
  function syncTime() {
    const d = video.duration;
    root.querySelector('[data-time="current"]').textContent = formatTime(video.currentTime);
    root.querySelector('[data-time="duration"]').textContent = formatTime(d);
    if (!scrubbing && Number.isFinite(d) && d > 0) {
      seek.value = String(Math.round((video.currentTime / d) * 1000));
      fill(seek, video.currentTime / d);
      seek.setAttribute("aria-valuetext", `${formatTime(video.currentTime)} / ${formatTime(d)}`);
    }
    const buffered = video.buffered;
    if (Number.isFinite(d) && d > 0 && buffered.length)
      root.querySelector(".xbw-player-buffer").style.width = `${(buffered.end(buffered.length - 1) / d) * 100}%`;
  }
  function syncState() {
    const playing = !video.paused && !video.ended;
    root.dataset.state = video.ended ? "ended" : playing ? "playing" : "paused";
    setIcon("toggle", video.ended ? "replay" : playing ? "pause" : "play", playing ? "一時停止" : "再生");
    const big = root.querySelector(".xbw-player-big");
    big.setAttribute("aria-label", video.ended ? "もう一度再生" : "再生");
    big.innerHTML = icon(video.ended ? "replay" : "play", 30);
    if (playing) scheduleHide(); else showControls(false);
  }
  function showControls(autoHide = true) {
    root.classList.remove("is-idle");
    clearTimeout(hideTimer);
    if (autoHide) scheduleHide();
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!video.paused && menu.hidden && !scrubbing) root.classList.add("is-idle");
    }, 2600);
  }
  async function play() {
    try { await video.play(); }
    catch (error) {
      // Browsers may refuse audible playback without a fresh gesture.
      if (error?.name === "NotAllowedError" && !video.muted) {
        video.muted = true; autoMuted = true; syncVolume();
        try { await video.play(); } catch { /* The play button remains. */ }
      }
    }
  }
  const toggle = () => (video.paused || video.ended ? play() : video.pause());
  function toggleMute() {
    autoMuted = false;
    if (video.muted || video.volume === 0) { video.muted = false; if (video.volume === 0) video.volume = 0.5; }
    else video.muted = true;
    savePrefs();
  }
  function savePrefs() {
    if (isGif) return;
    Object.assign(prefs, { volume: video.volume, muted: video.muted, rate: video.playbackRate });
    writePrefs(prefs);
    syncVolume();
  }

  // Quality -----------------------------------------------------------------
  function qualityOptions() {
    if (hls && levels.length) {
      const current = hls.autoLevelEnabled ? -1 : hls.currentLevel;
      const playingLevel = hls.levels[hls.currentLevel];
      return [
        { id: "auto", label: hls.autoLevelEnabled && playingLevel ? `自動（${qualityName(playingLevel.width, playingLevel.height)}）` : "自動", selected: current === -1 },
        ...levels.map(({ index, width, height, bitrate }) => ({ id: index, label: qualityName(width, height), detail: bitrate ? `${(bitrate / 1e6).toFixed(1)} Mbps` : "", selected: current === index })),
      ];
    }
    if (plan?.mode === "mp4" && plan.mp4.length)
      return plan.mp4.map((s, i) => ({ id: i, label: qualityName(s.width, s.height), detail: s.bitrate ? `${(s.bitrate / 1e6).toFixed(1)} Mbps` : "", selected: i === mp4Index }));
    return [];
  }
  function currentQualityLabel() {
    const option = qualityOptions().find((o) => o.selected);
    return option?.label || "標準";
  }
  function pickLevel(preference) {
    if (!levels.length) return -1;
    if (preference === "auto") return -1;
    if (preference === "max") return levels[0].index;
    const target = levels.find((l) => Math.min(l.width || l.height, l.height || l.width) <= preference) || levels.at(-1);
    return target.index;
  }
  function chooseQuality(id) {
    if (hls) {
      const level = id === "auto" ? -1 : Number(id);
      hls.currentLevel = level;
      if (level === -1) prefs.quality = "auto";
      else {
        const l = hls.levels[level];
        prefs.quality = level === levels[0].index ? "max" : Math.min(l.width || l.height, l.height || l.width);
      }
    } else if (plan?.mode === "mp4") {
      const index = Number(id);
      if (index === mp4Index) return;
      const { currentTime } = video, wasPlaying = !video.paused;
      mp4Index = index;
      video.src = plan.mp4[index].url;
      video.addEventListener("loadedmetadata", () => { video.currentTime = currentTime; if (wasPlaying) play(); }, { once: true });
      const s = plan.mp4[index];
      prefs.quality = index === 0 ? "max" : Math.min(s.width || s.height, s.height || s.width);
    }
    writePrefs(prefs);
    report();
  }
  function report() {
    const actual = video.videoWidth ? `${video.videoWidth.toLocaleString("ja-JP")} × ${video.videoHeight.toLocaleString("ja-JP")}` : "";
    onStatus(`${isGif ? "GIF" : `画質 ${currentQualityLabel()}`}${actual ? ` · ${actual}` : ""}${plan?.silent ? " · 音声トラック未取得" : ""}`);
  }

  // Menu --------------------------------------------------------------------
  function renderMenu(view = "root") {
    menuView = view;
    const item = (attrs, label, value = "", checked = null) =>
      `<button type="button" role="${checked === null ? "menuitem" : "menuitemradio"}" ${checked === null ? "" : `aria-checked="${checked}"`} class="xbw-player-item" ${attrs}><span>${label}</span><span class="xbw-player-item-value">${value}${checked ? icon("check", 18) : checked === null ? icon("chevron", 16) : ""}</span></button>`;
    if (view === "root") {
      const quality = qualityOptions();
      menu.innerHTML = [
        quality.length ? item('data-menu="quality"', "画質", esc(currentQualityLabel())) : "",
        isGif ? "" : item('data-menu="rate"', "再生速度", video.playbackRate === 1 ? "標準" : `${video.playbackRate}x`),
        `<button type="button" role="menuitemcheckbox" aria-checked="${video.loop}" class="xbw-player-item" data-menu-loop><span>ループ再生</span><span class="xbw-player-item-value">${video.loop ? icon("check", 18) : ""}</span></button>`,
      ].join("");
    } else {
      const back = `<button type="button" class="xbw-player-item xbw-player-back" data-menu="root">${icon("back", 18)}<span>${view === "quality" ? "画質" : "再生速度"}</span></button>`;
      const body = view === "quality"
        ? qualityOptions().map((o) => item(`data-quality="${o.id}"`, `${esc(o.label)}${o.detail ? ` <small>${esc(o.detail)}</small>` : ""}`, "", o.selected)).join("")
        : RATES.map((r) => item(`data-rate="${r}"`, r === 1 ? "標準" : `${r}x`, "", video.playbackRate === r)).join("");
      menu.innerHTML = back + body;
    }
  }
  function openMenu(open = menu.hidden) {
    menu.hidden = !open;
    root.querySelector('[data-player="menu"]').setAttribute("aria-expanded", String(open));
    if (open) { renderMenu("root"); showControls(false); menu.querySelector("button")?.focus(); }
    else if (!video.paused) scheduleHide();
  }

  // Fullscreen ----------------------------------------------------------------
  const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  async function toggleFullscreen() {
    try {
      if (fullscreenElement()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else if (root.requestFullscreen) await root.requestFullscreen();
      else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
    } catch { /* Fullscreen can be refused by the browser. */ }
  }
  const onFullscreen = () => {
    const active = fullscreenElement() === root || root.contains(fullscreenElement());
    root.classList.toggle("is-fullscreen", active);
    setIcon("fullscreen", active ? "compress" : "expand", active ? "全画面を終了" : "全画面");
  };
  document.addEventListener("fullscreenchange", onFullscreen);
  document.addEventListener("webkitfullscreenchange", onFullscreen);

  // Events ------------------------------------------------------------------
  root.addEventListener("click", (event) => {
    const quality = event.target.closest("[data-quality]");
    const rate = event.target.closest("[data-rate]");
    const sub = event.target.closest("[data-menu]");
    if (quality) { chooseQuality(quality.dataset.quality); renderMenu("root"); openMenu(false); return; }
    if (rate) { video.playbackRate = Number(rate.dataset.rate); savePrefs(); renderMenu("root"); openMenu(false); return; }
    if (sub) { renderMenu(sub.dataset.menu); menu.querySelector("button")?.focus(); return; }
    if (event.target.closest("[data-menu-loop]")) { video.loop = !video.loop; renderMenu("root"); return; }
    const action = event.target.closest("[data-player]")?.dataset.player;
    if (event.target === video) {
      // Touch: first tap reveals the controls, a tap on visible controls toggles.
      if (event.pointerType === "touch" && root.classList.contains("is-idle")) { showControls(); return; }
      if (!menu.hidden) { openMenu(false); return; }
      toggle(); return;
    }
    if (action === "toggle") toggle();
    else if (action === "mute") toggleMute();
    else if (action === "unmute") { toggleMute(); }
    else if (action === "menu") openMenu();
    else if (action === "fullscreen") toggleFullscreen();
    else if (action === "pip") (document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture()).catch(() => {});
  });
  video.addEventListener("dblclick", (event) => { event.preventDefault(); toggleFullscreen(); });
  root.addEventListener("pointermove", (event) => { if (event.pointerType !== "touch") showControls(); });
  root.addEventListener("pointerleave", () => { if (!video.paused && menu.hidden) root.classList.add("is-idle"); });
  root.addEventListener("focusin", () => showControls(false));
  seek.addEventListener("input", () => {
    scrubbing = true;
    const d = video.duration;
    if (Number.isFinite(d)) {
      const t = (Number(seek.value) / 1000) * d;
      fill(seek, t / d);
      root.querySelector('[data-time="current"]').textContent = formatTime(t);
      video.currentTime = t;
    }
  });
  seek.addEventListener("change", () => { scrubbing = false; syncTime(); if (!video.paused) scheduleHide(); });
  volume?.addEventListener("input", () => {
    autoMuted = false;
    video.volume = Number(volume.value) / 100;
    video.muted = video.volume === 0;
    savePrefs();
  });
  video.addEventListener("play", syncState);
  video.addEventListener("pause", syncState);
  video.addEventListener("ended", syncState);
  video.addEventListener("timeupdate", syncTime);
  video.addEventListener("progress", syncTime);
  video.addEventListener("durationchange", syncTime);
  video.addEventListener("volumechange", syncVolume);
  video.addEventListener("waiting", () => root.classList.add("is-waiting"));
  for (const type of ["playing", "canplay", "pause"]) video.addEventListener(type, () => root.classList.remove("is-waiting"));
  video.addEventListener("loadedmetadata", report);
  video.addEventListener("resize", report);
  video.addEventListener("error", () => {
    if (hls) return;
    if (plan?.mode === "mp4" && mp4Index < plan.mp4.length - 1) { chooseQuality(mp4Index + 1); return; }
    onError("動画を読み込めません。元のポストの公開状態や接続を確認してください。");
  });

  /** Keyboard shortcuts while the player belongs to the visible viewer. */
  function handleKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const inMenu = !menu.hidden && menu.contains(event.target);
    if (event.key === "Escape" && !menu.hidden) { openMenu(false); root.querySelector('[data-player="menu"]').focus(); return true; }
    if (inMenu) return false;
    const onRange = event.target?.matches?.('input[type="range"]');
    const key = event.key.toLowerCase();
    if (key === " " || key === "k") { if (event.target?.matches?.("button") && key === " ") return false; toggle(); }
    else if (key === "m" && !isGif) toggleMute();
    else if (key === "f") toggleFullscreen();
    else if (key === "j") video.currentTime = Math.max(0, video.currentTime - 10);
    else if (key === "l") video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
    else if (onRange) return false; // Native slider arrow handling.
    else return false;
    showControls();
    return true;
  }

  // Source ------------------------------------------------------------------
  function startMp4() {
    if (!plan?.mp4?.length) return false;
    const pref = prefs.quality;
    mp4Index = pref === "max" || pref === "auto" ? 0 : Math.max(0, plan.mp4.findIndex((s) => Math.min(s.width || s.height, s.height || s.width) <= pref));
    if (mp4Index < 0) mp4Index = plan.mp4.length - 1;
    plan.mode = "mp4";
    video.src = plan.mp4[mp4Index].url;
    return true;
  }
  if (!plan) {
    video.hidden = true;
    root.classList.add("is-empty");
    onError("動画の再生URLが未取得です。元のポストをXで一度再生してから、このメディアを開き直してください。再生情報は自動で補完されます。");
  } else if (plan.mode === "hls" && Hls.isSupported()) {
    hls = new Hls({
      enableWorker: false, capLevelToPlayerSize: false, maxBufferLength: 30, backBufferLength: 30,
      startLevel: -1,
      ...(plan.manifest ? { pLoader: loaderFor(plan.manifest) } : {}),
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (destroyed) return;
      levels = hls.levels.map((l, index) => ({ index, width: l.width, height: l.height, bitrate: l.bitrate }))
        .sort((a, b) => (b.height * (b.width || 1)) - (a.height * (a.width || 1)) || b.bitrate - a.bitrate);
      const wanted = pickLevel(prefs.quality);
      if (wanted === -1) hls.currentLevel = -1;
      else { hls.startLevel = wanted; hls.currentLevel = wanted; }
      report();
      if (autoplay) play();
    });
    hls.on(Hls.Events.LEVEL_SWITCHED, () => { report(); if (menuView === "quality" && !menu.hidden) renderMenu("quality"); });
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (!data.fatal || destroyed) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); return; }
      hls.destroy(); hls = null;
      if (!startMp4()) onError("動画を再生できません。接続を確認するか、元のポストを開いてください。");
      else if (autoplay) play();
    });
    hls.attachMedia(video);
    hls.loadSource(plan.url);
  } else if (plan.mode === "hls" && !plan.manifest && video.canPlayType("application/vnd.apple.mpegurl")) {
    // Safari's native HLS chooses quality by itself.
    video.src = plan.url;
    if (autoplay) play();
  } else if (startMp4()) {
    if (autoplay) play();
  } else onError("このブラウザでは動画の配信形式を再生できません。元のポストを開いてください。");
  syncVolume(); syncState(); syncTime();

  return {
    video,
    handleKey,
    destroy() {
      destroyed = true;
      clearTimeout(hideTimer);
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("webkitfullscreenchange", onFullscreen);
      if (fullscreenElement() && root.contains(fullscreenElement())) document.exitFullscreen?.().catch(() => {});
      hls?.destroy(); hls = null;
      video.pause(); video.removeAttribute("src"); video.load();
      root.remove();
    },
  };
}

/** Default playback preferences, editable from the viewer's settings. */
export const getPlayerPrefs = readPrefs;
export function setPlayerPrefs(patch) {
  const next = { ...readPrefs(), ...patch };
  writePrefs(next);
  return next;
}
