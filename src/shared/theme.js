import { DEFAULT_SETTINGS } from "./defaults.js";
import { accessibleAccent } from "./colors.js";

// Fallbacks are deliberately separate from measured values. X's UI is not a
// public design-token API; only computed styles of visible elements are read.
export const PALETTES = Object.freeze({
  light: { surface: "#ffffff", text: "#0f1419", secondary: "#536471", line: "#eff3f4", control: "#cfd9de", soft: "#f7f9f9", hover: "rgba(15,20,25,.08)", shade: "rgba(0,0,0,.2)" },
  dark: { surface: "#000000", text: "#e7e9ea", secondary: "#71767b", line: "#2f3336", control: "#536471", soft: "#16181c", hover: "rgba(231,233,234,.1)", shade: "rgba(91,112,131,.4)" },
  dim: { surface: "#15202b", text: "#f7f9f9", secondary: "#8b98a5", line: "#38444d", control: "#536471", soft: "#1e2732", hover: "rgba(247,249,249,.1)", shade: "rgba(91,112,131,.4)" },
});

export function parseColor(value) {
  if (/^#[\da-f]{6}$/i.test(value || "")) return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
  const match = String(value).match(/^rgba?\(([^)]+)\)$/);
  if (!match) return null;
  const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) && (parts.length < 4 || parts[3] >= .9) ? parts.slice(0, 3) : null;
}
const luminance = (rgb) => rgb.map((v) => v / 255).map((v) => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + .05) / (Math.min(luminance(a), luminance(b)) + .05);
export function classifyTheme(background, fallback = "light") {
  const rgb = parseColor(background);
  if (!rgb) return fallback;
  if (luminance(rgb) > .35) return "light";
  return rgb[2] > 20 && rgb[2] - rgb[0] > 8 ? "dim" : "dark";
}
const asHex = (color) => {
  const rgb = parseColor(color);
  return rgb ? `#${rgb.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("")}` : null;
};

const anchorSelector = '[data-testid="primaryColumn"], [data-testid="sidebarColumn"], [data-testid="tweetText"], [data-testid="User-Name"], [data-testid="SideNav_NewTweet_Button"], [data-testid="tweetButtonInline"], main, nav, h1, h2';
function visible(selector) {
  return Array.from(document.querySelectorAll(selector)).slice(0, 24).find((node) => node.getClientRects().length && getComputedStyle(node).visibility !== "hidden");
}
function surfaceOf(node) {
  while (node) {
    const color = getComputedStyle(node).backgroundColor;
    if (parseColor(color)) return color;
    node = node.parentElement;
  }
  return null;
}

export function measureXTheme() {
  const primary = visible('[data-testid="primaryColumn"]') || visible("main");
  const body = document.body;
  const background = surfaceOf(primary || body);
  const mode = classifyTheme(background, matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const values = { ...PALETTES[mode] };
  const bg = parseColor(background) || parseColor(values.surface);
  if (background) values.surface = background;
  const text = visible('[data-testid="tweetText"]') || visible('nav a[href="/home"]') || visible('h2[role="heading"], h1, h2') || body;
  const textStyle = text && getComputedStyle(text);
  const foreground = parseColor(textStyle?.color);
  if (foreground && contrast(bg, foreground) >= 4.5) values.text = textStyle.color;
  const secondary = visible('[data-testid="User-Name"] a[href*="/status/"]') || visible('article time');
  const secondaryColor = secondary && getComputedStyle(secondary).color;
  const secondaryRGB = parseColor(secondaryColor);
  if (secondaryRGB && Math.max(...secondaryRGB) - Math.min(...secondaryRGB) < 45 && contrast(bg, secondaryRGB) >= 4.5 && secondaryColor !== values.text) values.secondary = secondaryColor;
  if (primary) {
    const computed = getComputedStyle(primary);
    const border = ["Left", "Right", "Bottom"].find((side) => parseFloat(computed[`border${side}Width`]) > 0 && parseColor(computed[`border${side}Color`]));
    if (border) values.line = computed[`border${border}Color`];
  }
  let accent = "#1d9bf0";
  for (const selector of ['[data-testid="SideNav_NewTweet_Button"]', '[data-testid="tweetButtonInline"]', '[data-testid="tweetText"] a']) {
    const element = visible(selector);
    if (!element) continue;
    const s = getComputedStyle(element);
    const color = selector.endsWith(" a") ? s.color : s.backgroundColor;
    const rgb = parseColor(color);
    if (rgb && Math.max(...rgb) - Math.min(...rgb) > 35) { accent = asHex(color); break; }
  }
  const font = textStyle?.fontFamily || getComputedStyle(body || document.documentElement).fontFamily;
  const bodySize = parseFloat(textStyle?.fontSize);
  const bodyLine = parseFloat(textStyle?.lineHeight);
  return { mode, values, accent, font, size: bodySize >= 12 && bodySize <= 20 ? bodySize : 15, leading: bodyLine >= 16 && bodyLine <= 32 && bodySize <= 20 ? bodyLine : 20 };
}

// One observer per bundle. Theme changes update CSS variables only: no DOM
// replacement, focus changes, storage writes, post reads, or changes to X CSS.
const subscribers = new Set();
let observer, timer, media;
function schedule() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const measured = measureXTheme();
    for (const sync of subscribers) sync(measured);
  }, 80);
}
function observe() {
  if (observer) return;
  media = matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", schedule);
  observer = new MutationObserver((records) => {
    if (records.some(({ target, type, addedNodes, removedNodes }) => {
      if (!(target instanceof Element) || target.closest('[id^="xbw-"]')) return false;
      if (type === "attributes") return target === document.documentElement || target === document.body || target.id === "react-root" || target.matches(anchorSelector + ',meta[name="theme-color"],link[rel="stylesheet"]');
      return target === document.head || [...addedNodes, ...removedNodes].some((node) => node instanceof Element && !node.id.startsWith("xbw-") && (node.matches(anchorSelector + ",style,link") || node.querySelector(anchorSelector)));
    })) schedule();
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-theme", "content", "media", "href"], childList: true, subtree: true });
  document.fonts?.ready.then(schedule).catch(() => {});
}

export function createThemeSync(target, getSettings, { source = true, onChange } = {}) {
  let last = "";
  function sync(measured = source ? measureXTheme() : null) {
    const settings = getSettings();
    const mode = settings.theme === "system"
      ? measured?.mode || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
      : settings.theme;
    const values = measured?.mode === mode ? measured.values : PALETTES[mode];
    const accent = settings.accent === DEFAULT_SETTINGS.accent ? measured?.accent || "#1d9bf0" : settings.accent;
    const tokens = {
      ...values,
      canvas: values.surface,
      side: values.soft,
      accent,
      "accent-deep": accessibleAccent(accent),
      "x-font": measured?.font || 'TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
      "x-size": `${measured?.size || 15}px`,
      "x-leading": `${measured?.leading || 20}px`,
      "font-delta": `${settings.fontSize - DEFAULT_SETTINGS.fontSize}px`,
      "user-font": `${settings.fontSize}px`,
    };
    const signature = JSON.stringify({ mode, tokens });
    if (signature === last) return mode;
    last = signature;
    for (const [name, value] of Object.entries(tokens)) target.style.setProperty(`--${name}`, value);
    target.dataset.theme = mode;
    target.style.colorScheme = mode === "light" ? "light" : "dark";
    onChange?.(mode);
    return mode;
  }
  const update = () => sync();
  if (source) { subscribers.add(sync); observe(); }
  else matchMedia("(prefers-color-scheme: dark)").addEventListener("change", update);
  sync();
  return { update };
}
