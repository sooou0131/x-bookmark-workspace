// Persist only stable, validated CDN URLs. A MediaSource blob belongs to the
// current page and cannot be played after that page has closed.
export function safeMediaUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password &&
      /(^|\.)(twimg\.com|twitter\.com|x\.com)$/i.test(url.hostname) ? url.href : "";
  } catch { return ""; }
}

export function originalImageUrl(value) {
  const safe = safeMediaUrl(value);
  if (!safe) return "";
  const url = new URL(safe);
  if (url.hostname !== "pbs.twimg.com" || !url.pathname.startsWith("/media/")) return safe;
  const file = url.pathname.match(/\.(jpg|jpeg|png|webp)(?::\w+)?$/i);
  if (file) {
    url.pathname = url.pathname.slice(0, file.index);
    url.searchParams.set("format", file[1].toLowerCase());
  }
  url.searchParams.set("name", "orig");
  url.searchParams.sort();
  return url.href;
}

export function videoIdentity(value) {
  return safeMediaUrl(value).match(/\/(?:ext_tw_video(?:_thumb)?|amplify_video(?:_thumb)?|tweet_video(?:_thumb)?)\/([^/?\.]+)/)?.[1] || "";
}

// X serves HLS as a master playlist with separate video and audio renditions,
// plus fragmented MP4 segments. Only whole playable resources are kept.
export function sourceKind(value) {
  const url = safeMediaUrl(value);
  if (!url || new URL(url).hostname !== "video.twimg.com") return "";
  const path = new URL(url).pathname;
  if (/\.m3u8$/i.test(path)) {
    if (/\/pl\/(?:mp4a|aud)\//i.test(path)) return "audio";
    if (/\/pl\/(?:avc1|hevc|vp09|av01)\/|\/\d{2,5}x\d{2,5}\//i.test(path)) return "variant";
    return "master";
  }
  if (!/\.mp4$/i.test(path) || /\/aud\//i.test(path) || /\/vid\/(?:[a-z0-9]+\/)?\d+\/\d+\/\d{2,5}x\d{2,5}\//i.test(path)) return "";
  return "mp4";
}

export function videoSource(value) {
  const url = safeMediaUrl(typeof value === "string" ? value : value?.url);
  const kind = sourceKind(url);
  if (!kind) return null;
  const path = new URL(url).pathname;
  const dimensions = path.match(/\/(\d{2,5})x(\d{2,5})\//);
  const positive = (n) => Number.isFinite(Number(n)) ? Math.max(0, Math.min(1e9, Number(n))) : 0;
  const bitrate = positive(value?.bitrate || (kind === "audio" ? path.match(/\/pl\/(?:mp4a|aud)\/(\d+)\//i)?.[1] : 0));
  return {
    url, type: kind === "mp4" ? "mp4" : "hls",
    width: positive(value?.width || dimensions?.[1]),
    height: positive(value?.height || dimensions?.[2]),
    bitrate,
  };
}

export function normalizeMedia(items, legacyImage = "") {
  const input = Array.isArray(items) && items.length ? items.slice(0, 16) :
    safeMediaUrl(legacyImage) ? [{ type: /\/tweet_video_thumb\//.test(legacyImage) ? "gif" : videoIdentity(legacyImage) ? "video" : "photo", url: legacyImage, poster: legacyImage }] : [];
  const result = [], seen = new Set();
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const type = ["video", "gif"].includes(item.type) ? item.type : "photo";
    const alt = String(item.alt || "").slice(0, 2000);
    let media;
    if (type === "photo") {
      const url = originalImageUrl(item.url || item.previewUrl);
      if (!url) continue;
      media = { type, url, previewUrl: safeMediaUrl(item.previewUrl || item.url) || url, alt };
    } else {
      const poster = safeMediaUrl(item.poster || item.previewUrl);
      const candidates = [...(Array.isArray(item.sources) ? item.sources.slice(0, 24) : []), item.url];
      const sources = [...new Map(candidates.map(videoSource).filter(Boolean).map((s) => [s.url, s])).values()];
      if (!poster && !sources.length) continue;
      media = { type, poster, sources, alt };
    }
    const identity = media.url || videoIdentity(media.poster) || media.poster || media.sources?.[0]?.url;
    if (seen.has(identity)) continue;
    seen.add(identity);
    result.push(media);
  }
  return result;
}

export const mediaForPost = (post) => normalizeMedia(post.media, post.image);

// Enrichment must not discard an already captured playable source or reorder
// the saved post. Used when the user revisits an older bookmark on X.
export function mergeMedia(previous, next) {
  const result = normalizeMedia(previous);
  for (const item of normalizeMedia(next)) {
    const key = item.url || videoIdentity(item.poster) || item.poster || item.sources?.[0]?.url;
    const index = result.findIndex((m) => (m.url || videoIdentity(m.poster) || m.poster || m.sources?.[0]?.url) === key);
    if (index < 0) result.push(item);
    else if (item.type !== "photo") result[index] = normalizeMedia([{ ...result[index], ...item, sources: [...result[index].sources, ...item.sources] }])[0];
    else if (!result[index].alt && item.alt) result[index] = { ...result[index], alt: item.alt };
  }
  return result.slice(0, 16);
}

export function preferredSource(sources) {
  return playbackPlan(sources)?.primary;
}

// Choose how to play a saved video. A master playlist already links the
// separate audio track. Older saves may only hold a video rendition and its
// audio playlist; those are recombined into a local master playlist.
export function playbackPlan(sources = []) {
  const list = (sources || []).map((s) => ({ ...s, kind: sourceKind(s.url) || (s.type === "mp4" ? "mp4" : s.type === "hls" ? "master" : "") })).filter((s) => s.kind);
  const masters = list.filter((s) => s.kind === "master");
  const variants = list.filter((s) => s.kind === "variant").sort((a, b) => b.height * b.width - a.height * a.width);
  const audio = list.filter((s) => s.kind === "audio").sort((a, b) => b.bitrate - a.bitrate);
  const mp4 = list.filter((s) => s.kind === "mp4").sort((a, b) => (b.bitrate || b.width * b.height) - (a.bitrate || a.width * a.height));
  if (masters.length) return { mode: "hls", primary: masters[0], url: masters[0].url, mp4 };
  if (variants.length && audio.length) return { mode: "hls", primary: variants[0], url: SYNTHETIC_MASTER, manifest: synthesizeMaster(variants, audio[0]), mp4 };
  if (mp4.length) return { mode: "mp4", primary: mp4[0], mp4 };
  if (variants.length) return { mode: "hls", primary: variants[0], url: SYNTHETIC_MASTER, manifest: synthesizeMaster(variants), silent: true, mp4 };
  return null;
}

// Served by the player's playlist loader; never requested from the network.
export const SYNTHETIC_MASTER = "https://video.twimg.com/__xbw__/master.m3u8";
function synthesizeMaster(variants, audio) {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:6", "#EXT-X-INDEPENDENT-SEGMENTS"];
  if (audio) lines.push(`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,URI="${audio.url}"`);
  for (const v of variants) {
    const pixels = (v.width || 640) * (v.height || 360);
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${Math.round(pixels * 2.2) + (audio?.bitrate || 0)}${v.width && v.height ? `,RESOLUTION=${v.width}x${v.height}` : ""}${audio ? ',AUDIO="aud"' : ""}`, v.url);
  }
  return lines.join("\n") + "\n";
}
