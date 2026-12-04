import { normalizePost } from "../shared/defaults.js";
import { readMedia } from "./media-capture.js";
export const POST_SELECTOR = 'article[data-testid="tweet"], article';
export function findPost(target) {
  if (!(target instanceof Element)) return null;
  return target.closest(POST_SELECTOR);
}
export function isInteractive(target, article) {
  if (isEditable(target)) return true;
  const control = target.closest(
    'a[href], button, [role="button"], [role="link"], video, audio',
  );
  if (!control || control === article) return false;
  // X can make the whole card clickable. Allow its background and photo
  // to start a hold, while leaving the post's actual controls alone.
  if (!article.contains(control) && control.matches('[role="link"], a[href]'))
    return false;
  const photo = target.closest('[data-testid="tweetPhoto"]');
  return !(
    photo &&
    article.contains(photo) &&
    (control.matches('a[href*="/status/"][href*="/photo/"]') ||
      (control === photo && control.matches('[role="link"]:not(a[href])')))
  );
}
export function isEditable(target) {
  return Boolean(
    target instanceof Element &&
    target.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]',
    ),
  );
}
export function readPost(article) {
  if (!article?.isConnected) return null;
  const dateLink =
    article.querySelector('a[href*="/status/"] time')?.closest("a") ||
    article.querySelector('a[href*="/status/"]');
  if (!dateLink) return null;
  const user = article.querySelector('[data-testid="User-Name"]');
  const labels = Array.from(user?.querySelectorAll("span") || [])
    .map((e) => e.textContent.trim())
    .filter(Boolean);
  const handle = labels.find((x) => x.startsWith("@")) || "";
  const author = labels.find((x) => !x.startsWith("@") && x !== "·") || handle;
  const text =
    article.querySelector('[data-testid="tweetText"]')?.innerText ||
    article.querySelector('[data-testid="tweetText"]')?.textContent ||
    "";
  const image =
    article.querySelector('[data-testid="tweetPhoto"] img')?.currentSrc ||
    article.querySelector('[data-testid="tweetPhoto"] img')?.src ||
    "";
  const avatar =
    article.querySelector('[data-testid^="UserAvatar"] img')?.currentSrc ||
    article.querySelector('[data-testid^="UserAvatar"] img')?.src ||
    "";
  try {
    return normalizePost({
      url: new URL(dateLink.getAttribute("href"), location.href).href,
      author,
      handle,
      text,
      image,
      media: readMedia(article),
      avatar,
      postedAt: dateLink.querySelector("time")?.getAttribute("datetime") || "",
    });
  } catch {
    return null;
  }
}
export function loadedPosts() {
  return Array.from(document.querySelectorAll(POST_SELECTOR))
    .map(readPost)
    .filter(Boolean);
}
