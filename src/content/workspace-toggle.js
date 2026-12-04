import { icon } from "../shared/icons.js";

export function setupWorkspaceToggle(root, onToggle) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "workspace-toggle";
  button.disabled = true;
  button.setAttribute("aria-label", "ブックマーク整理のオン・オフ");
  button.setAttribute("aria-keyshortcuts", "Alt+1");
  button.innerHTML = icon("power", 26) + '<span class="toggle-indicator" aria-hidden="true"></span>';
  const status = document.createElement("span");
  status.className = "toggle-status";
  status.setAttribute("role", "status");
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onToggle();
  });
  root.append(button, status);

  // Find the actual floating controls by geometry. Inline Grok icons, sidebar
  // links and post actions are excluded. X's hashed CSS classes aren't used.
  let timer = 0;
  function position() {
    timer = 0;
    const width = document.documentElement.clientWidth;
    const height = innerHeight;
    const candidates = [];
    for (const element of document.querySelectorAll('button,[role="button"],a[aria-label],a[href="/i/grok"]')) {
      if (element.closest('article,nav,header,[role="navigation"],[id^="xbw-"]')) continue;
      const r = element.getBoundingClientRect();
      if (r.width < 36 || r.width > 88 || r.height < 36 || r.height > 88 || Math.abs(r.width - r.height) > 16 || r.right < width - 100 || r.right > width + 1 || r.top < height * .5 || r.bottom > height + 1) continue;
      let parent = element, fixed = false, nativeControl = false;
      for (let i = 0; parent && i < 8; i++, parent = parent.parentElement) {
        const label = ["aria-label", "title", "data-testid", "href"].map((key) => parent.getAttribute(key) || "").join(" ");
        if (/grok|chat|チャット|メッセージ|message|dm.?drawer/i.test(label)) nativeControl = true;
        if (getComputedStyle(parent).position === "fixed") { fixed = true; break; }
      }
      if (fixed && getComputedStyle(element).visibility !== "hidden") candidates.push({ rect: r, nativeControl });
    }
    const nativeCandidates = candidates.filter((item) => item.nativeControl);
    const columnCandidates = (nativeCandidates.length ? nativeCandidates : candidates).map((item) => item.rect);
    columnCandidates.sort((a, b) => b.right - a.right);
    const anchor = columnCandidates[0];
    if (anchor) {
      const column = columnCandidates.filter((r) => Math.abs(r.right - anchor.right) < 12);
      const top = Math.min(...column.map((r) => r.top));
      const size = Math.max(44, Math.min(64, anchor.width));
      button.style.setProperty("--toggle-size", `${size}px`);
      button.style.right = `${Math.max(8, width - anchor.right)}px`;
      button.style.bottom = `${Math.max(16, height - top + 12)}px`;
      root.host.style.setProperty("--toggle-clearance", `${Math.max(16, height - top + 12) + size + 16}px`);
    } else {
      button.style.removeProperty("--toggle-size");
      button.style.removeProperty("right");
      button.style.removeProperty("bottom");
      root.host.style.removeProperty("--toggle-clearance");
    }
  }
  const schedule = () => { if (!timer) timer = setTimeout(position, 180); };
  const observer = new MutationObserver((records) => {
    if (records.some(({ target, addedNodes, removedNodes }) =>
      !target.closest?.('[id^="xbw-"]') && [...addedNodes, ...removedNodes].some((node) =>
        node instanceof Element && !node.closest('article,[id^="xbw-"]') &&
        (node.matches('button,[role="button"],a') || node.querySelector('button,[role="button"],a'))
      )
    )) schedule();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("popstate", schedule);
  position();
  return {
    update(enabled, announce = false) {
      button.disabled = false;
      button.setAttribute("aria-pressed", String(enabled));
      const label = `ブックマーク整理：${enabled ? "オン" : "オフ"}`;
      button.setAttribute("aria-label", `${label}。クリックで${enabled ? "オフ" : "オン"}`);
      button.title = `${label}（⌥1で切り替え）`;
      if (announce) status.textContent = label;
    },
    error() { status.textContent = "オン・オフの状態を保存できませんでした。もう一度お試しください"; },
  };
}
