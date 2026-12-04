// The Firefox build uses the native WebExtension API. The userscript build
// installs its own adapter before loading either interface.
export const runtime = globalThis.__xbwBrowser || globalThis.browser;
