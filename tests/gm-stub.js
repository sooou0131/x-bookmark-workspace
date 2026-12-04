// Browser test double for the documented Violentmonkey APIs.
window.GM = {
  async getValue(key, fallback) {
    const value = localStorage.getItem(`gm:${key}`);
    return value === null ? fallback : JSON.parse(value);
  },
  async setValue(key, value) {
    localStorage.setItem(`gm:${key}`, JSON.stringify(value));
  },
};
window.GM_addValueChangeListener = (key, callback) => {
  window.addEventListener("storage", (event) => {
    if (event.key === `gm:${key}`)
      callback(
        key,
        event.oldValue && JSON.parse(event.oldValue),
        event.newValue && JSON.parse(event.newValue),
        true,
      );
  });
  return "listener";
};
window.__testMenuCommands = {};
window.GM_registerMenuCommand = (label, callback) => {
  window.__testMenuCommands[label] = callback;
  return label;
};
