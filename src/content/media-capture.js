import { normalizeMedia, videoSource, videoIdentity } from "../shared/media-model.js";

const streams = new Map();
let listener = () => {};
function remember(url) {
  const source = videoSource(url), id = videoIdentity(url);
  if (!source || !id) return false;
  const list = streams.get(id) || [];
  if (list.some((s) => s.url === source.url)) return false;
  list.push(source);
  streams.set(id, list.slice(-24));
  if (streams.size > 400) streams.delete(streams.keys().next().value);
  return true;
}
// Reading resource URLs avoids injecting into or replacing X's fetch/XHR.
// Match by media ID, never by the timing of the last video request.
try {
  for (const entry of performance.getEntriesByType("resource")) remember(entry.name);
  const observer = new PerformanceObserver((entries) => {
    let changed = false;
    for (const entry of entries.getEntries()) changed = remember(entry.name) || changed;
    if (changed) listener();
  });
  observer.observe({ type: "resource", buffered: true });
} catch { /* DOM sources still work without Resource Timing. */ }
export const onMediaCaptured = (callback) => { listener = callback; };

export function readMedia(article) {
  const result = [];
  const seenPlayers = new Set();
  for (const element of article.querySelectorAll('[data-testid="tweetPhoto"] img, video, [data-testid="videoPlayer"]')) {
    if (element.closest('article') !== article) continue;
    const player = element.closest('[data-testid="videoPlayer"]');
    const video = element.matches("video") ? element : player?.querySelector("video") || element.querySelector?.("video");
    const isVideo = Boolean(video || player || element.matches('[data-testid="videoPlayer"]'));
    if (isVideo) {
      const owner = player || video || element;
      if (seenPlayers.has(owner)) continue;
      seenPlayers.add(owner);
      const poster = video?.poster || owner.querySelector("img")?.src || "";
      const sources = [video?.currentSrc, video?.src, ...Array.from(video?.querySelectorAll("source") || [], (s) => s.src)]
        .map(videoSource).filter(Boolean);
      const id = videoIdentity(poster) || sources.map((s) => videoIdentity(s.url)).find(Boolean);
      const type = /\/tweet_video(?:_thumb)?\//.test(poster || sources[0]?.url || "") ? "gif" : "video";
      result.push({ type, poster, sources: [...sources, ...(streams.get(id) || [])] });
    } else {
      const url = element.currentSrc || element.src;
      const id = videoIdentity(url);
      result.push(id ? { type: /\/tweet_video_thumb\//.test(url) ? "gif" : "video", poster: url, sources: streams.get(id) || [] } : { type: "photo", url, alt: element.alt });
    }
  }
  return normalizeMedia(result);
}
