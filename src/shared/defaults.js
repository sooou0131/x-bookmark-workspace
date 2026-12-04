import { safeMediaUrl, normalizeMedia } from "./media-model.js";
export { safeMediaUrl } from "./media-model.js";
export const INBOX = "__inbox__";
export const FOLDER_SIZE_LIMITS = Object.freeze([70, 300]);
export const GLOBAL_FOLDER_SIZE_LIMITS = Object.freeze([70, 200]);
export const HOLD_DURATIONS = Object.freeze([100, 500, 1000, 2000, 5000]);
export const DEFAULT_SETTINGS = Object.freeze({
  holdMs: 2000,
  backdropOpacity: 20,
  backdropBlur: 6,
  backdropColor: "#000000",
  previewScale: 100,
  previewShadow: 28,
  animationMs: 220,
  motionIntensity: 100,
  dropAnimation: true,
  effects: true,
  exitOnBlankClick: true,
  theme: "system",
  accent: "#368dd6",
  density: "comfortable",
  fontSize: 14,
  panelOpacity: 88,
  folderOpacity: 100,
  folderRadius: 12,
  folderSize: 100,
  folderIcon: "classic",
  folderNames: "always",
  gridGap: 12,
  autoSize: true,
  folderView: "free",
  postView: "feed",
});
export const COLORS = [
  "#368dd6",
  "#7287d8",
  "#7b9b87",
  "#d4a35f",
  "#ce7f83",
  "#9b86ae",
  "#7e9da8",
];
export const VALID_SETTINGS = {
  holdMs: { choices: HOLD_DURATIONS },
  backdropOpacity: [0, 80],
  backdropBlur: [0, 20],
  previewScale: [80, 120],
  previewShadow: [0, 60],
  animationMs: [0, 600],
  motionIntensity: [0, 100],
  fontSize: [12, 20],
  panelOpacity: [55, 100],
  folderOpacity: [30, 100],
  folderRadius: [0, 24],
  folderSize: GLOBAL_FOLDER_SIZE_LIMITS,
  gridGap: [4, 32],
  theme: ["system", "light", "dark"],
  density: ["compact", "comfortable"],
  folderView: ["grid", "list", "free"],
  postView: ["icons", "list", "feed", "media"],
  folderIcon: ["classic", "outline"],
  folderNames: ["always", "compact"],
  effects: "boolean",
  exitOnBlankClick: "boolean",
  dropAnimation: "boolean",
  autoSize: "boolean",
  backdropColor: "color",
  accent: "color",
};
export function cleanSettings(input = {}) {
  const out = { ...DEFAULT_SETTINGS };
  for (const [key, rule] of Object.entries(VALID_SETTINGS)) {
    const value = input[key];
    if (rule.choices) {
      if (typeof value === "number" && Number.isFinite(value)) {
        // Move older slider settings to the nearest choice; prefer a longer
        // hold at a tie so normal clicks don't unexpectedly enter the mode.
        out[key] = rule.choices.reduce((closest, candidate) =>
          Math.abs(candidate - value) <= Math.abs(closest - value) ? candidate : closest,
        );
      }
    } else if (Array.isArray(rule) && typeof rule[0] === "number") {
      if (typeof value === "number" && Number.isFinite(value))
        out[key] = Math.min(rule[1], Math.max(rule[0], value));
    } else if (Array.isArray(rule)) {
      if (rule.includes(value)) out[key] = value;
    } else if (rule === "boolean") {
      if (typeof value === "boolean") out[key] = value;
    } else if (
      rule === "color" &&
      typeof value === "string" &&
      /^#[0-9a-f]{6}$/i.test(value)
    )
      out[key] = value;
  }
  return out;
}
export function safeText(value, length = 10000) {
  return String(value ?? "").slice(0, length);
}
export function safePostUrl(value) {
  try {
    const url = new URL(value);
    if (
      !["x.com", "www.x.com", "twitter.com", "www.twitter.com"].includes(
        url.hostname,
      ) ||
      !/^https?:$/.test(url.protocol)
    )
      return "";
    const match = url.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
    return match ? `https://x.com/${match[1]}/status/${match[2]}` : "";
  } catch {
    return "";
  }
}
export function normalizePost(post) {
  const url = safePostUrl(post?.url);
  const id = url.match(/\/status\/(\d+)/)?.[1];
  if (!id) throw new Error("ポストのURLを取得できませんでした");
  return {
    id,
    url,
    author: safeText(post.author, 200),
    handle: safeText(post.handle, 100),
    text: safeText(post.text),
    postedAt: safeText(post.postedAt, 50),
    image: safeMediaUrl(post.image),
    media: normalizeMedia(post.media, post.image),
    avatar: safeMediaUrl(post.avatar),
  };
}
export function postKey(folderId, postId) {
  return `${folderId}:${postId}`;
}
