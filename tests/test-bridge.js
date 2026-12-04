// Added only to the temporary test copy, never to the shipped extension.
window.addEventListener("message", (event) => {
  if (event.source !== window || typeof event.data !== "string") return;
  let message;
  try {
    message = JSON.parse(event.data);
  } catch {
    return;
  }
  if (!message.__xbwTestRequest) return;
  browser.runtime
    .sendMessage(message.payload)
    .then((data) =>
      window.postMessage(
        JSON.stringify({ __xbwTestResponse: message.id, data }),
        "*",
      ),
    );
});
browser.storage.onChanged.addListener((changes, area) =>
  window.postMessage(
    JSON.stringify({ __xbwTestChanged: true, changes, area }),
    "*",
  ),
);
window.postMessage(JSON.stringify({ __xbwTestReady: true }), "*");
