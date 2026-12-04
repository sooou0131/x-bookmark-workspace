import { COLORS, FOLDER_SIZE_LIMITS } from "./defaults.js";
import { escapeHTML as esc } from "./icons.js";

export function folderFields(folder, settings, palette = false) {
  const color = folder?.color || settings.accent;
  const icon = folder?.icon || settings.folderIcon;
  const [min, max] = FOLDER_SIZE_LIMITS;
  const swatches = palette
    ? COLORS.map((c) => `<button type="button" class="color-option" data-color="${c}" aria-label="色 ${c}" aria-pressed="${c === color}" style="background:${c}"></button>`).join("")
    : "";
  return `
    <label for="folder-name">名前</label>
    <input id="folder-name" name="name" type="text" maxlength="100" value="${esc(folder?.name || "")}" required autofocus>
    <label for="folder-color">色</label>
    <div class="color-options">${swatches}<input id="folder-color" name="color" type="color" value="${esc(color)}"></div>
    <label for="folder-icon">アイコン</label>
    <select id="folder-icon" name="icon">
      <option value="classic" ${icon === "classic" ? "selected" : ""}>塗りつぶし</option>
      <option value="outline" ${icon === "outline" ? "selected" : ""}>アウトライン</option>
    </select>
    <label for="folder-size">フォルダの大きさ（%）</label>
    <input id="folder-size" name="size" type="number" min="${min}" max="${max}" step="any" value="${esc(folder?.size ?? 100)}" required>`;
}

export function readFolderFields(form) {
  const values = new FormData(form);
  return {
    name: values.get("name"),
    color: values.get("color"),
    icon: values.get("icon"),
    size: Number(values.get("size")),
  };
}
