let xbwReady = false,
  xbwSequence = 0;
const xbwPending = [],
  xbwCallbacks = new Map(),
  xbwListeners = [];
window.browser = {
  runtime: {
    sendMessage(payload) {
      return new Promise((resolve) => {
        const id = ++xbwSequence;
        xbwCallbacks.set(id, resolve);
        const msg = JSON.stringify({ __xbwTestRequest: true, id, payload });
        if (xbwReady) window.postMessage(msg, "*");
        else xbwPending.push(msg);
      });
    },
  },
  storage: {
    onChanged: {
      addListener(fn) {
        xbwListeners.push(fn);
      },
    },
  },
};
window.addEventListener("message", (event) => {
  if (event.source !== window || typeof event.data !== "string") return;
  let msg;
  try {
    msg = JSON.parse(event.data);
  } catch {
    return;
  }
  if (msg.__xbwTestReady) {
    xbwReady = true;
    xbwPending.splice(0).forEach((m) => window.postMessage(m, "*"));
  }
  if (msg.__xbwTestResponse) {
    xbwCallbacks.get(msg.__xbwTestResponse)?.(msg.data);
    xbwCallbacks.delete(msg.__xbwTestResponse);
  }
  if (msg.__xbwTestChanged)
    xbwListeners.forEach((fn) => fn(msg.changes, msg.area));
});
