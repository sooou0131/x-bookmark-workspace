import { FOLDER_SIZE_LIMITS } from "../shared/defaults.js";

export const resizeDirections = ["nw", "n", "ne", "w", "e", "sw", "s", "se"];
const folderSelector = "[data-folder]";
const holdMs = 500;
const dragThreshold = 5;
const arrows = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const clampSize = (size) => clamp(size, ...FOLDER_SIZE_LIMITS);

export function folderScale(size, data) {
  const dense = data.settings.autoSize && data.folders.length > 9;
  return (data.settings.folderSize / 100) * (size / 100) * (dense ? 0.77 : 1);
}

function fit(x, y, width, height, bounds) {
  return {
    x: clamp(x, 0, Math.max(0, bounds.width - width)),
    y: clamp(y, 0, Math.max(0, bounds.height - height)),
  };
}

function normalized({ x, y }, width, height, bounds) {
  return {
    x: x / Math.max(1, bounds.width - width),
    y: y / Math.max(1, bounds.height - height),
  };
}

function keepClearOfPanel(point, width, height, bounds, panel) {
  const left = panel.left - bounds.left - 8;
  const right = panel.right - bounds.left + 8;
  const top = panel.top - bounds.top - 8;
  const bottom = panel.bottom - bounds.top + 8;
  const overlaps = ({ x, y }) =>
    x < right && x + width > left && y < bottom && y + height > top;
  if (!overlaps(point)) return point;
  const distance = ({ x, y }) => Math.hypot(x - point.x, y - point.y);
  return [
    fit(left - width, point.y, width, height, bounds),
    fit(point.x, bottom, width, height, bounds),
  ].filter((candidate) => !overlaps(candidate))
    .sort((a, b) => distance(a) - distance(b))[0] ?? point;
}

export function setupFolderInteractions({
  root,
  getData,
  canInteract,
  hasSelectedPost,
  openFolder,
  saveSelectedPost,
  saveLayout,
  onIdle,
  onError,
}) {
  let gesture = null;
  let selection = null;
  let menuState = null;
  let skipPointerClick = false;
  let savingLayout = false;
  let opening = false;
  const stage = () => root.querySelector(".free-stage");
  const menu = () => root.getElementById("folder-context-menu");
  const folder = (id) => getData().folders.find((entry) => entry.id === id);
  const itemFrom = (target) => target.closest?.(folderSelector);
  const selectorFor = (id) => `[data-folder="${CSS.escape(id)}"]`;
  const visibleItem = (id, onStage) => {
    const item = root.querySelector(`${onStage ? ".free-stage" : ".folder-scroll"} ${selectorFor(id)}`);
    if (item?.getClientRects().length) return item;
    return Array.from(root.querySelectorAll(selectorFor(id))).find((entry) => entry.getClientRects().length);
  };

  function select(id) {
    selection = id;
    for (const item of root.querySelectorAll(".folder-selected")) item.classList.remove("folder-selected");
    if (id) for (const item of root.querySelectorAll(selectorFor(id))) item.classList.add("folder-selected");
  }

  function closeMenu(restoreFocus = false) {
    if (!menuState) return;
    const { id, onStage } = menuState;
    menuState = null;
    menu().hidden = true;
    if (restoreFocus) visibleItem(id, onStage)?.focus({ preventScroll: true });
  }

  function showMenu(item, x, y) {
    const id = item.dataset.folder;
    const entry = folder(id);
    if (!entry) return;
    select(id);
    const panel = menu();
    menuState = { id, onStage: item.parentElement === stage() };
    panel.querySelector(".folder-menu-name").textContent = entry.name;
    panel.setAttribute("aria-label", `${entry.name}の操作`);
    panel.querySelector('[data-folder-command="save"]').hidden = !hasSelectedPost();
    panel.querySelector('[data-folder-command="reset-size"]').hidden = entry.size === 100;
    panel.querySelector('[data-folder-command="reset-position"]').hidden = !entry.position;
    panel.hidden = false;
    const { width, height } = panel.getBoundingClientRect();
    panel.style.left = `${clamp(x, 8, Math.max(8, innerWidth - width - 8))}px`;
    panel.style.top = `${clamp(y, 8, Math.max(8, innerHeight - height - 8))}px`;
    panel.querySelector('[data-folder-command="open"]').focus({ preventScroll: true });
  }

  async function open(id, action) {
    if (opening || !folder(id)) return;
    opening = true;
    try {
      await openFolder(id, action);
    } catch (error) {
      onError(error);
    } finally {
      opening = false;
    }
  }

  async function persist(entry, changes, feedback) {
    if (savingLayout) return;
    savingLayout = true;
    try {
      await saveLayout(entry, changes, feedback);
    } catch (error) {
      onError(error);
    } finally {
      savingLayout = false;
      onIdle(true);
    }
  }

  function startLayout(g) {
    const workspace = stage();
    if (!g.canMove || !workspace.getClientRects().length) return false;
    g.bounds = workspace.getBoundingClientRect();
    const from = g.source.getBoundingClientRect();
    g.item = g.source;
    if (!g.onStage) {
      g.item = g.source.cloneNode(true);
      g.item.tabIndex = -1;
      g.item.setAttribute("aria-hidden", "true");
      workspace.append(g.item);
    }
    const rect = g.item.getBoundingClientRect();
    const offsetX = ((g.startX - from.left) / from.width) * rect.width;
    const offsetY = ((g.startY - from.top) / from.height) * rect.height;
    const origin = fit(g.startX - g.bounds.left - offsetX, g.startY - g.bounds.top - offsetY, rect.width, rect.height, g.bounds);
    g.start = { ...origin, width: rect.width, height: rect.height, size: g.entry.size };
    g.current = g.start;
    g.phase = "layout";
    workspace.classList.add("laying-out");
    g.item.dataset.folderGesture = g.direction ? "resize" : "move";
    g.item.style.left = "0px";
    g.item.style.top = "0px";
    select(g.entry.id);
    return true;
  }

  function preview(g, settling = false) {
    const { start, bounds, item, direction, entry } = g;
    const dx = g.x - g.startX;
    const dy = g.y - g.startY;
    let { x, y, size, width, height } = start;
    if (direction) {
      const sx = direction.includes("w") ? -1 : direction.includes("e") ? 1 : 0;
      const sy = direction.includes("n") ? -1 : direction.includes("s") ? 1 : 0;
      // Project the pointer onto the icon's resize axis to preserve its shape.
      const artX = 80 * sx;
      const artY = 64 * sy;
      const change = (dx * artX + dy * artY) / (artX ** 2 + artY ** 2);
      const scale = folderScale(100, getData());
      size = clampSize(Math.round(entry.size + (change * 100) / scale));
      item.style.setProperty("--folder-scale", String((scale * size) / 100));
      ({ width, height } = item.getBoundingClientRect());
      x += (start.width - width) * (sx < 0 ? 1 : sx === 0 ? 0.5 : 0);
      y += (start.height - height) * (sy < 0 ? 1 : sy === 0 ? 0.5 : 0);
    } else {
      x += dx;
      y += dy;
    }
    let point = fit(x, y, width, height, bounds);
    if (settling) point = keepClearOfPanel(point, width, height, bounds, root.querySelector(".shelf").getBoundingClientRect());
    item.style.translate = `${point.x}px ${point.y}px`;
    g.current = { ...point, width, height, size };
  }

  function finish(commit, event) {
    const g = gesture;
    if (!g || (event && event.pointerId !== g.pointerId)) return;
    gesture = null;
    clearTimeout(g.timer);
    cancelAnimationFrame(g.frame);
    if (g.phase !== "press" || !commit) skipPointerClick = true;
    if (g.source.hasPointerCapture(g.pointerId)) g.source.releasePointerCapture(g.pointerId);
    if (g.phase !== "layout") {
      onIdle(false);
      return;
    }
    if (commit && event) {
      g.x = event.clientX;
      g.y = event.clientY;
      preview(g, true);
    }
    const { x, y, width, height, size } = g.current;
    const moved = !g.onStage || Math.hypot(x - g.start.x, y - g.start.y) > 0.5;
    delete g.item.dataset.folderGesture;
    stage().classList.remove("laying-out");
    if (commit && (g.direction ? size !== g.entry.size : moved)) {
      const changes = { position: normalized({ x, y }, width, height, g.bounds) };
      if (g.direction) changes.size = size;
      void persist(g.entry, changes, g.direction ? "size" : "position");
    } else onIdle(true);
  }

  document.addEventListener("pointerdown", (event) => {
    if (menuState && !event.composedPath().includes(menu())) closeMenu();
  }, true);

  root.addEventListener("pointerdown", (event) => {
    if (gesture) return;
    skipPointerClick = false;
    if (event.button !== 0 || !event.isPrimary || !canInteract()) return;
    const source = itemFrom(event.target);
    const entry = source && folder(source.dataset.folder);
    if (!entry) return;
    const onStage = source.parentElement === stage();
    const direction = onStage ? event.target.closest("[data-resize]")?.dataset.resize : null;
    const g = {
      entry, source, onStage, direction,
      canMove: !savingLayout && getData().settings.folderView === "free",
      pointerId: event.pointerId, phase: "press", startX: event.clientX, startY: event.clientY,
      frame: 0,
    };
    gesture = g;
    try { source.setPointerCapture(g.pointerId); } catch {}
    g.timer = setTimeout(() => {
      if (gesture !== g || g.phase !== "press") return;
      g.phase = "menu";
      showMenu(source, g.startX + 6, g.startY + 6);
    }, holdMs);
  });

  root.addEventListener("pointermove", (event) => {
    const g = gesture;
    if (!g || g.pointerId !== event.pointerId) return;
    g.x = event.clientX;
    g.y = event.clientY;
    if (g.phase === "press" && Math.hypot(g.x - g.startX, g.y - g.startY) >= dragThreshold) {
      clearTimeout(g.timer);
      if (!startLayout(g)) g.phase = "cancelled";
    }
    if (g.phase !== "layout") return;
    event.preventDefault();
    if (!g.frame) g.frame = requestAnimationFrame(() => {
      g.frame = 0;
      preview(g);
    });
  });

  root.addEventListener("pointerup", (event) => finish(true, event));
  root.addEventListener("pointercancel", (event) => finish(false, event));
  root.addEventListener("lostpointercapture", (event) => finish(false, event));

  root.addEventListener("contextmenu", (event) => {
    const item = itemFrom(event.target);
    if (!item || !canInteract()) return;
    event.preventDefault();
    if (gesture?.phase === "layout") return;
    if (gesture) {
      clearTimeout(gesture.timer);
      gesture.phase = "menu";
    }
    const rect = item.getBoundingClientRect();
    const atPointer = event.clientX !== 0 || event.clientY !== 0;
    showMenu(item, atPointer ? event.clientX : rect.left, atPointer ? event.clientY : rect.bottom);
  });

  root.addEventListener("click", (event) => {
    if (skipPointerClick && event.detail !== 0 && event.target.closest?.("[data-folder],[data-folder-command]")) {
      skipPointerClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const command = event.target.closest("[data-folder-command]")?.dataset.folderCommand;
    if (command && menuState) {
      const entry = folder(menuState.id);
      closeMenu(true);
      if (!entry) return;
      if (command === "save") void saveSelectedPost(entry.id);
      else if (command === "reset-size") void persist(entry, { size: 100 }, "size");
      else if (command === "reset-position") void persist(entry, { position: null }, "position");
      else void open(entry.id, command);
      return;
    }
    const item = itemFrom(event.target);
    if (!item || !canInteract() || event.detail > 1) return;
    select(item.dataset.folder);
    void open(item.dataset.folder);
  }, true);

  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && (menuState || gesture)) {
      event.preventDefault();
      finish(false);
      closeMenu(true);
      return;
    }
    if (menuState && menu().contains(event.target)) {
      if (event.key === "Tab") closeMenu(true);
      const items = Array.from(menu().querySelectorAll('[role="menuitem"]:not([hidden])'));
      const index = items.indexOf(root.activeElement);
      const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[event.key];
      if (next !== undefined) {
        event.preventDefault();
        items[next]?.focus({ preventScroll: true });
      }
      return;
    }
    const item = itemFrom(event.target);
    const entry = item && folder(item.dataset.folder);
    if (!entry || !canInteract() || gesture || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      const { left, bottom } = item.getBoundingClientRect();
      showMenu(item, left, bottom);
    } else if (["+", "=", "-"].includes(event.key)) {
      event.preventDefault();
      const size = clampSize(entry.size + (event.key === "-" ? -5 : 5));
      if (size !== entry.size) void persist(entry, { size }, "size");
    } else if (item.parentElement === stage() && Object.hasOwn(arrows, event.key)) {
      event.preventDefault();
      const [dx, dy] = arrows[event.key];
      const bounds = stage().getBoundingClientRect();
      const { left, top, width, height } = item.getBoundingClientRect();
      const point = keepClearOfPanel(
        fit(left - bounds.left + dx, top - bounds.top + dy, width, height, bounds),
        width, height, bounds, root.querySelector(".shelf").getBoundingClientRect(),
      );
      void persist(entry, { position: normalized(point, width, height, bounds) }, null);
    }
  });

  return {
    get pointerActive() { return !!gesture; },
    cancel() { finish(false); closeMenu(); },
    afterRender(focused) {
      if (selection && !folder(selection)) selection = null;
      if (menuState && !folder(menuState.id)) closeMenu();
      select(selection);
      if (focused?.matches(folderSelector) && !focused.isConnected)
        visibleItem(focused.dataset.folder, focused.hasAttribute("data-floating"))?.focus({ preventScroll: true });
    },
  };
}
